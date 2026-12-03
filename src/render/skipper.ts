// Skipper articulé : bassin, colonne, cou/tête, bras et jambes à deux segments.
// Les mains vont chercher leurs cibles (stick de barre, manivelle, bout) par cinématique inverse ;
// le corps se penche, s'accroupit, marche et regarde autour de lui.
import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const UP = 0.31, FORE = 0.29, THIGH = 0.45, SHIN = 0.46;

export interface Pose {
  /** Cibles des mains, en coordonnées du groupe parent (le pont), ou null : bras le long du corps. */
  handL: T.Vector3 | null; handR: T.Vector3 | null;
  /** Inclinaison latérale (rad, + vers tribord du skipper), avant (rad), accroupissement 0..1. */
  lean: number; bend: number; crouch: number;
  /** Phase de marche (rad) ou null à l'arrêt. */
  walk: number | null;
  /** Où regarde la tête (rad, + à gauche). */
  look: number;
  t: number;
  /** Assis 0..1 (bassin posé au niveau de la racine, cuisses à l'horizontale vers l'avant du corps). */
  sit?: number;
  /** Assis : angle du genou (rad, 0 = jambes tendues, π/2 = tibias à la verticale). */
  sitKnee?: number;
  /** Hochement de tête (rad, négatif : il lève les yeux). */
  nod?: number;
}

const std = (c: string, r = 0.7) => new T.MeshStandardMaterial({ color: c, roughness: r });
const mats = new Map<string, T.MeshStandardMaterial>();
/** Matériaux partagés entre tous les marins (une couleur = un matériau). */
const mat = (c: string, r = 0.7, metal = 0): T.MeshStandardMaterial => {
  const k = c + r + metal; let m = mats.get(k);
  if (!m) { m = std(c, r); m.metalness = metal; mats.set(k, m); }
  return m;
};
/** Couleur assombrie (panneaux, poignets) : f < 0 assombrit, f > 0 éclaircit. */
function shade(c: string, f: number): string {
  const col = new T.Color(c);
  if (f < 0) col.multiplyScalar(1 + f); else col.lerp(new T.Color('#ffffff'), f);
  return '#' + col.getHexString();
}

/** Pièce de vêtement ou de corps : géométrie, matériau, position, rotation, échelle (dans le repère de l'articulation). */
type Piece = [T.BufferGeometry, T.Material, number[]?, number[]?, number[]?];
/** Fusionne les pièces d'une articulation par matériau : peu d'appels de dessin, même avec 60 marins. */
function bake(g: T.Group, pieces: Piece[]): void {
  const by = new Map<T.Material, T.BufferGeometry[]>();
  const m = new T.Matrix4(), q = new T.Quaternion(), e = new T.Euler();
  for (const [geo, mt, p = [0, 0, 0], r = [0, 0, 0], sc = [1, 1, 1]] of pieces) {
    const gg = (geo.index ? geo.toNonIndexed() : geo.clone());
    for (const k of Object.keys(gg.attributes)) if (k !== 'position' && k !== 'normal') gg.deleteAttribute(k);
    m.compose(new T.Vector3(p[0], p[1], p[2]), q.setFromEuler(e.set(r[0], r[1], r[2])), new T.Vector3(sc[0], sc[1], sc[2]));
    gg.applyMatrix4(m);
    (by.get(mt) ?? by.set(mt, []).get(mt)!).push(gg);
  }
  const box = new T.Box3(); let best: T.Material | null = null, bestN = 0;
  for (const [mt, list] of by) {
    const merged = mergeGeometries(list, false);
    if (!merged) continue;
    const o = new T.Mesh(merged, mt); o.castShadow = true; o.userData.hi = true; g.add(o);
    merged.computeBoundingBox(); box.union(merged.boundingBox!);
    const n = merged.attributes.position.count; if (n > bestN) { bestN = n; best = mt; }
  }
  // version de loin : une seule forme simple par articulation, de la couleur dominante
  if (best && !box.isEmpty()) {
    const c = box.getCenter(new T.Vector3()), sz = box.getSize(new T.Vector3());
    const lo = new T.Mesh(PROXY, best); lo.position.copy(c); lo.scale.set(Math.max(0.01, sz.x / 2), Math.max(0.01, sz.y / 2), Math.max(0.01, sz.z / 2));
    lo.visible = false; lo.userData.lo = true; g.add(lo);
  }
}
const PROXY = new T.IcosahedronGeometry(1, 1);

/** Niveau de détail d'un marin : 0 = complet, 1 = silhouette simplifiée (de loin). */
export function setManLod(root: T.Object3D, lod: 0 | 1): void {
  const u = root.userData as { lod?: number; hi?: T.Object3D[]; lo?: T.Object3D[] };
  if (u.lod === lod) return;
  if (!u.hi) { u.hi = []; u.lo = []; root.traverse(o => { if (o.userData.hi) u.hi!.push(o); else if (o.userData.lo) u.lo!.push(o); }); }
  for (const o of u.hi) o.visible = lod === 0;
  for (const o of u.lo!) o.visible = lod === 1;
  u.lod = lod;
}
const SPH = (r: number, w = 16, h = 12) => new T.SphereGeometry(r, w, h);
/** Déforme les sommets d'une géométrie (sculpture procédurale). */
function sculpt(g: T.BufferGeometry, f: (v: T.Vector3) => void): T.BufferGeometry {
  const p = g.attributes.position as T.BufferAttribute, v = new T.Vector3();
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); f(v); p.setXYZ(i, v.x, v.y, v.z); }
  g.computeVertexNormals(); return g;
}
/**
 * Membre fuselé (bras, cuisse, mollet) : tour de révolution du haut (r1) vers le bas (r2), extrémités arrondies,
 * léger galbe musculaire placé à `belly` (0 = bas, 1 = haut). Centré sur l'origine, axe y, longueur `len` hors bouts.
 */
function limb(r1: number, r2: number, len: number, bulge = 0.12, belly = 0.65): T.BufferGeometry {
  const pts: T.Vector2[] = [], h = len / 2;
  for (let k = 0; k <= 5; k++) { const a = (k / 5) * Math.PI / 2; pts.push(new T.Vector2(r2 * Math.sin(a), -h - r2 * Math.cos(a))); }
  for (let k = 1; k < 10; k++) {
    const t = k / 10, r = r2 + (r1 - r2) * t;
    pts.push(new T.Vector2(r * (1 + bulge * Math.exp(-Math.pow((t - belly) / 0.28, 2))), -h + len * t));
  }
  for (let k = 0; k <= 5; k++) { const a = Math.PI / 2 - (k / 5) * Math.PI / 2; pts.push(new T.Vector2(r1 * Math.sin(a), h + r1 * Math.cos(a))); }
  return new T.LatheGeometry(pts, 14);
}
/** Bosses et creux d'un visage, sur une sphère unité : direction, amplitude (fraction du rayon), largeur. */
const FACE: [number, number, number, number, number, number][] = [
  [0.33, 0.13, -0.93, -0.11, 0.17, 1], [-0.33, 0.13, -0.93, -0.11, 0.17, 1], // orbites
  [0.3, 0.3, -0.9, 0.05, 0.2, 1], [-0.3, 0.3, -0.9, 0.05, 0.2, 1],             // arcades sourcilières
  [0.55, -0.12, -0.8, 0.07, 0.24, 1], [-0.55, -0.12, -0.8, 0.07, 0.24, 1],     // pommettes
  [0, -0.66, -0.75, 0.12, 0.22, 1],                                             // menton
  [0, -0.36, -0.93, 0.05, 0.2, 1],                                              // bouche
  [0.85, -0.5, -0.1, -0.12, 0.35, 1], [-0.85, -0.5, -0.1, -0.12, 0.35, 1],     // joues creuses vers la mâchoire
  [0.92, 0.3, -0.2, -0.06, 0.3, 1], [-0.92, 0.3, -0.2, -0.06, 0.3, 1],         // tempes
  [0, -0.95, 0.3, -0.25, 0.45, 1],                                              // dessous du crâne (nuque)
];
/** Tête sculptée : crâne allongé, mâchoire, menton, orbites, pommettes (visage vers -z). */
function headGeo(r: number, jaw: number): T.BufferGeometry {
  const n = new T.Vector3(), c = new T.Vector3();
  return sculpt(new T.SphereGeometry(r, 32, 24), v => {
    n.copy(v).normalize(); let d = 0;
    for (const [x, y, z, a, w] of FACE) { c.set(x, y, z).normalize(); d += a * Math.exp(-n.distanceToSquared(c) / (w * w)); }
    if (n.y < 0) d -= 0.1 * (1 - jaw) * Math.pow(-n.y, 1.5) * Math.abs(n.x); // mâchoire plus ou moins carrée
    v.addScaledVector(n, d * r);
    v.x *= 0.9; v.y *= 1.12; if (n.z > 0 && n.y > -0.3) v.z *= 1.06;
  });
}
/** Thorax en trapèze : large aux épaules qui tombent, aplati devant-derrière. */
const chestGeo = () => sculpt(new T.SphereGeometry(1, 28, 18), v => {
  const y = v.y, x = v.x;
  v.x = x * (0.185 + 0.04 * Math.max(0, y) - 0.02 * Math.max(0, -y));
  v.z = v.z * (0.13 - 0.02 * y) - (v.z < 0 ? 0.012 * Math.max(0, 0.6 - Math.abs(y)) : 0); // un peu de poitrine
  v.y = y * 0.19 - (y > 0 ? 0.07 * x * x : 0);
});

export class Skipper {
  readonly root = new T.Group();
  private hips = new T.Group(); private spine = new T.Group(); private chest = new T.Group(); private neck = new T.Group();
  readonly head = new T.Group();
  private sh: T.Group[] = []; private el: T.Group[] = []; private wr: T.Group[] = [];
  private th: T.Group[] = []; private kn: T.Group[] = []; private ft: T.Group[] = [];
  private v = new T.Vector3(); private w = new T.Vector3(); private m = new T.Matrix4(); private q = new T.Quaternion();
  private ax = new T.Vector3(); private ay = new T.Vector3(); private az = new T.Vector3();

  /**
   * col : couleur de l'équipe (veste) ; v : numéro de l'équipier, qui fait varier visage, cheveux, barbe,
   * lunettes et couvre-chef.
   */
  constructor(col: string, v = 0) {
    const tones = ['#e0ac86', '#c08560', '#8a5a3c', '#efc6a4', '#a66f4b'], hairs = ['#2b1d14', '#6b4423', '#c9a062', '#141414', '#8a3b1c'];
    const skinC = tones[v % tones.length], hairC = hairs[(v * 3 + 1) % hairs.length];
    const skin = mat(skinC, 0.6), skinD = mat(shade(skinC, -0.18), 0.65), lip = mat(shade(skinC, -0.32), 0.5), hair = mat(hairC, 0.9);
    const jacket = mat(col, 0.5), panel = mat(shade(col, -0.45), 0.6), light = mat('#d9dde0', 0.35, 0.3);
    const pants = mat('#1b2631', 0.85), pad = mat('#3b4752', 0.8), boot = mat('#2b3035', 0.5), sole = mat('#e9ecee', 0.6);
    const glove = mat('#22272c', 0.75), strap = mat('#30363c', 0.7), vestM = mat('#2a3036', 0.6), accent = mat('#ff6a1f', 0.6);
    const glass = mat('#0d1418', 0.08, 0.6), frame = mat('#e8ecef', 0.4), eyeW = mat('#f4f1ea', 0.3), iris = mat(['#3b2a1a', '#2d5a7a', '#4a6a3a', '#1c1c1c'][v % 4], 0.2);
    const beard = v % 5 === 2, pony = v % 5 === 1, shades = v % 2 === 0, beanie = v % 4 === 3;
    this.root.add(this.hips); this.hips.position.y = 0.95;
    // --- bassin : salopette, ceinture du gilet ---
    bake(this.hips, [
      [SPH(1, 18, 12), pants, [0, -0.02, 0], [0, 0, 0], [0.17, 0.12, 0.12]],
      [new T.TorusGeometry(0.155, 0.02, 6, 20), strap, [0, 0.07, 0], [Math.PI / 2, 0, 0], [1.05, 0.78, 1]],
    ]);
    for (const s of [-1, 1]) {
      const th = new T.Group(); th.position.set(s * 0.095, -0.05, 0); this.hips.add(th);
      bake(th, [[limb(0.092, 0.068, THIGH - 0.14, 0.1, 0.7), pants, [0, -THIGH / 2, 0], [0, 0, 0], [1, 1, 1.05]]]);
      const kn = new T.Group(); kn.position.y = -THIGH; th.add(kn);
      bake(kn, [
        [limb(0.066, 0.05, SHIN - 0.14, 0.14, 0.72), pants, [0, -SHIN / 2, 0]],
        [SPH(1, 12, 8), pad, [0, -0.02, -0.055], [0, 0, 0], [0.06, 0.08, 0.035]], // genouillère
        [new T.CylinderGeometry(0.068, 0.062, 0.16, 14), boot, [0, -SHIN + 0.07, 0]], // tige de botte
        [new T.TorusGeometry(0.068, 0.008, 6, 16), panel, [0, -SHIN + 0.15, 0], [Math.PI / 2, 0, 0]],
      ]);
      const ft = new T.Group(); ft.position.y = -SHIN; kn.add(ft);
      bake(ft, [
        [sculpt(new T.SphereGeometry(1, 16, 10), q => { q.x *= 0.055; q.y *= 0.045; q.z *= q.z < 0 ? 0.16 : 0.07; q.y += q.z < 0 ? -0.004 : 0; }), boot, [0, -0.025, -0.045]],
        [new T.BoxGeometry(0.11, 0.022, 0.27), sole, [0, -0.062, -0.05]],
      ]);
      this.th.push(th); this.kn.push(kn); this.ft.push(ft);
    }
    // --- tronc : veste de quart, gilet gonflable à sangles ---
    this.hips.add(this.spine); this.spine.position.y = 0.08;
    bake(this.spine, [
      [SPH(1, 20, 14), jacket, [0, 0.13, 0], [0, 0, 0], [0.165, 0.17, 0.118]],
      [new T.TorusGeometry(0.16, 0.012, 6, 22), panel, [0, 0.0, 0], [Math.PI / 2, 0, 0], [1.02, 0.74, 1]], // bas de veste
    ]);
    this.spine.add(this.chest); this.chest.position.y = 0.3;
    {
      const P: Piece[] = [
        [chestGeo(), jacket, [0, 0.03, 0]],
        [new T.BoxGeometry(0.01, 0.3, 0.008), panel, [0, 0.02, -0.142]], // fermeture éclair
        [new T.CylinderGeometry(0.08, 0.1, 0.1, 16, 1, true), jacket, [0, 0.215, 0.005]], // col montant
        [new T.TorusGeometry(0.08, 0.009, 6, 18), panel, [0, 0.265, 0.005], [Math.PI / 2, 0, 0]],
        [new T.TorusGeometry(0.105, 0.03, 8, 22), vestM, [0, 0.175, 0.015], [Math.PI / 2 + 0.15, 0, 0], [1.08, 1, 1]], // gilet gonflable autour du cou
        [new T.TorusGeometry(0.105, 0.006, 4, 22, Math.PI), accent, [0, 0.165, 0.0], [Math.PI / 2 + 0.15, 0, Math.PI], [1.08, 1.25, 1]], // liseré du gilet
      ];
      for (const sx of [-1, 1]) {
        P.push([new T.BoxGeometry(0.045, 0.3, 0.012), strap, [sx * 0.08, 0.0, -0.138], [0.1, 0, sx * -0.08]]); // sangles devant
        P.push([new T.BoxGeometry(0.045, 0.28, 0.012), strap, [sx * 0.08, 0.02, 0.128], [-0.1, 0, sx * 0.08]]);  // et dans le dos
        P.push([SPH(1, 14, 10), jacket, [sx * 0.195, 0.11, 0], [0, 0, sx * -0.4], [0.072, 0.06, 0.075]]); // épaules (deltoïdes)
        P.push([new T.BoxGeometry(0.07, 0.012, 0.006), light, [sx * 0.11, -0.05, -0.136], [0, 0, 0]]); // bande réfléchissante
        P.push([sculpt(new T.BoxGeometry(0.02, 0.28, 0.17, 1, 6, 1), q => { q.z *= 1 - 2.5 * q.y * q.y; }), panel, [sx * 0.19, -0.03, 0.0]]); // flanc sombre
      }
      bake(this.chest, P);
    }
    // --- cou, tête : visage sculpté, yeux, sourcils, nez, bouche, oreilles, cheveux, barbe ; casquette ou bonnet ---
    this.chest.add(this.neck); this.neck.position.y = 0.25;
    bake(this.neck, [
      [new T.CylinderGeometry(0.044, 0.052, 0.12, 12), skin, [0, 0.04, 0.008]],
      [new T.BoxGeometry(0.02, 0.06, 0.02), skinD, [0, 0.02, -0.04], [0.3, 0, 0]], // pomme d'Adam / gorge
    ]);
    this.neck.add(this.head); this.head.position.y = 0.13;
    {
      const capCol = v % 3 === 0 ? col : v % 3 === 1 ? '#f2f2ee' : '#1f2a36';
      const capM = mat(capCol, 0.7), R = 0.098;
      const P: Piece[] = [
        [headGeo(R, beard ? 0.9 : v % 2 ? 0.4 : 0.7), skin, [0, 0, 0]],
        // nez : arête et bout, ailes
        [sculpt(new T.BoxGeometry(0.018, 0.05, 0.026, 1, 3, 1), q => { q.x *= 1 + (0.025 - q.y) * 12; q.z -= (0.025 - q.y) * 0.25; }), skin, [0, -0.008, -0.096], [-0.12, 0, 0]],
        [SPH(0.012, 10, 8), skin, [0, -0.033, -0.109]],
        [SPH(0.009, 8, 6), skin, [-0.012, -0.036, -0.101]], [SPH(0.009, 8, 6), skin, [0.012, -0.036, -0.101]],
        // bouche
        [new T.CapsuleGeometry(0.0055, 0.03, 3, 8), lip, [0, -0.06, -0.093], [0, 0, Math.PI / 2], [1, 1, 0.7]],
        [new T.CapsuleGeometry(0.004, 0.024, 3, 8), lip, [0, -0.068, -0.091], [0, 0, Math.PI / 2], [1, 1, 0.7]],
        // oreilles
        [SPH(1, 10, 8), skin, [-0.088, -0.005, 0.008], [0, 0, 0], [0.012, 0.03, 0.02]], [SPH(1, 10, 8), skin, [0.088, -0.005, 0.008], [0, 0, 0], [0.012, 0.03, 0.02]],
        // cheveux : calotte arrière et côtés
        [new T.SphereGeometry(R * 1.04, 22, 14, 0, Math.PI * 2, 0, Math.PI * 0.62), hair, [0, 0.008, 0.012], [-0.45, 0, 0], [0.92, 1.12, 1.04]],
      ];
      // yeux (cachés derrière les lunettes de soleil pour certains), sourcils
      for (const sx of [-1, 1]) {
        P.push([SPH(0.0125, 10, 8), eyeW, [sx * 0.03, 0.012, -0.08]]);
        P.push([SPH(0.0062, 8, 6), iris, [sx * 0.03, 0.012, -0.0915]]);
        P.push([new T.BoxGeometry(0.03, 0.006, 0.008), hair, [sx * 0.031, 0.034, -0.091], [0.1, 0, sx * -0.12]]);
        P.push([new T.BoxGeometry(0.008, 0.035, 0.012), hair, [sx * 0.082, 0.0, -0.035], [0, 0, 0]]); // pattes
      }
      if (shades) {
        P.push([new T.CylinderGeometry(R * 1.03, R * 1.0, 0.026, 18, 1, true, Math.PI - 0.95, 1.9), glass, [0, 0.014, 0.002], [0, 0, 0], [0.92, 1, 1.02]]);
        P.push([new T.CylinderGeometry(R * 1.035, R * 1.035, 0.006, 18, 1, true, Math.PI - 0.95, 1.9), frame, [0, 0.028, 0.002], [0, 0, 0], [0.92, 1, 1.02]]);
      }
      if (beard) {
        // barbe courte qui suit la mâchoire, moustache
        P.push([sculpt(new T.SphereGeometry(R * 1.02, 22, 12, 0, Math.PI * 2, Math.PI * 0.52, Math.PI * 0.4), q => { q.x *= 0.92; q.y *= 1.12; }), hair, [0, -0.004, 0.0]]);
        P.push([new T.CapsuleGeometry(0.006, 0.034, 3, 8), hair, [0, -0.051, -0.094], [0, 0, Math.PI / 2], [1, 1, 0.8]]);
      }
      if (pony) {
        // queue de cheval qui sort sous la casquette
        P.push([limb(0.022, 0.012, 0.13, 0.25, 0.7), hair, [0, -0.06, 0.11], [0.35, 0, 0]]);
        P.push([new T.TorusGeometry(0.016, 0.005, 5, 10), panel, [0, 0.0, 0.1], [Math.PI / 2 - 0.35, 0, 0]]);
      }
      if (beanie) {
        P.push([new T.SphereGeometry(R * 1.1, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), capM, [0, 0.022, 0.006], [0, 0, 0], [0.94, 1.08, 1.04]]);
        P.push([new T.CylinderGeometry(R * 1.03, R * 1.03, 0.04, 18, 1, true), mat(shade(capCol, -0.3), 0.8), [0, 0.03, 0.006], [0, 0, 0], [0.94, 1, 1.04]]);
      } else {
        // casquette : calotte, visière courbe, bouton ; ouverture à l'arrière
        P.push([new T.SphereGeometry(R * 1.07, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), capM, [0, 0.03, 0.006], [0, 0, 0], [0.93, 0.95, 1.03]]);
        P.push([sculpt(new T.CylinderGeometry(0.075, 0.075, 0.006, 18, 1, false, -Math.PI / 2 - 1.1, 2.2), q => { q.y -= q.x * q.x * 2.2; }), capM, [0, 0.036, -0.066], [0.16, 0, 0], [1.05, 1, 1.25]]);
        P.push([SPH(0.01, 6, 4), capM, [0, 0.135, 0.006]]);
        P.push([new T.TorusGeometry(R * 1.0, 0.005, 4, 20), mat(shade(capCol, -0.25), 0.7), [0, 0.034, 0.006], [Math.PI / 2, 0, 0], [0.93, 1.03, 1]]);
      }
      bake(this.head, P);
    }
    // --- bras : manches fuselées, poignets, mains à doigts (mitaines : bouts des doigts nus) ---
    for (const s of [-1, 1]) {
      const sh = new T.Group(); sh.position.set(s * 0.215, 0.13, 0); this.chest.add(sh);
      bake(sh, [[limb(0.062, 0.05, UP - 0.1, 0.12, 0.7), jacket, [0, -UP / 2, 0]], [new T.BoxGeometry(0.01, UP * 0.75, 0.02), panel, [s * 0.058, -UP / 2, 0]]]);
      const el = new T.Group(); el.position.y = -UP; sh.add(el);
      bake(el, [
        [limb(0.052, 0.044, FORE - 0.09, 0.1, 0.75), jacket, [0, -FORE / 2, 0]],
        [new T.CylinderGeometry(0.047, 0.049, 0.05, 12), panel, [0, -FORE + 0.035, 0]], // poignet en néoprène
      ]);
      const wr = new T.Group(); wr.position.y = -FORE; el.add(wr);
      const hp: Piece[] = [
        [SPH(1, 12, 10), glove, [0, -0.04, 0], [0, 0, 0], [0.04, 0.05, 0.02]], // paume
        [limb(0.012, 0.011, 0.03), glove, [s * -0.035, -0.035, -0.022], [0.6, 0, s * 0.6]], // pouce
        [SPH(0.011, 6, 5), skin, [s * -0.046, -0.06, -0.038]],
      ];
      for (let f = 0; f < 4; f++) {
        const fx = (f - 1.5) * 0.017;
        hp.push([limb(0.0095, 0.009, 0.022), glove, [fx, -0.094, -0.012], [0.7, 0, 0]]);     // première phalange (mitaine)
        hp.push([limb(0.0085, 0.008, 0.016 - Math.abs(f - 1.5) * 0.003), skin, [fx, -0.108, -0.035], [1.9, 0, 0]]); // bout des doigts replié
      }
      bake(wr, hp);
      this.sh.push(sh); this.el.push(el); this.wr.push(wr);
    }
  }

  /** Cinématique inverse à deux segments : place l'épaule et le coude pour que la main touche la cible. */
  private reach(i: number, target: T.Vector3 | null, side: number, rest: number): void {
    const sh = this.sh[i], el = this.el[i];
    if (!target) {
      sh.quaternion.setFromEuler(new T.Euler(rest, 0, side * 0.12)); el.rotation.set(-0.35 - rest * 0.3, 0, 0);
      return;
    }
    // cible dans le repère du thorax
    const D = this.chest.worldToLocal(this.v.copy(target)).sub(sh.position);
    const d = Math.min(D.length(), (UP + FORE) * 0.995), n = D.normalize();
    const cosA = (UP * UP + d * d - FORE * FORE) / (2 * UP * d), A = Math.acos(Math.max(-1, Math.min(1, cosA)));
    const cosE = (UP * UP + FORE * FORE - d * d) / (2 * UP * FORE), bend = Math.PI - Math.acos(Math.max(-1, Math.min(1, cosE)));
    // le coude part vers le bas, l'arrière et l'extérieur
    const pole = this.w.set(side * 0.6, -1, 0.5);
    const p = pole.sub(this.ax.copy(n).multiplyScalar(pole.dot(n))).normalize();
    const upper = this.ay.copy(n).multiplyScalar(Math.cos(A)).addScaledVector(p, Math.sin(A)).normalize();
    // repère local du bras : y le long de l'humérus (vers l'épaule), z vers la cible
    const y = upper.clone().negate();
    const z = this.az.copy(n).addScaledVector(upper, -n.dot(upper)).normalize();
    const x = new T.Vector3().crossVectors(y, z);
    this.m.makeBasis(x, y, z); this.q.setFromRotationMatrix(this.m); sh.quaternion.copy(this.q);
    el.rotation.set(-bend, 0, 0);
  }

  update(p: Pose): void {
    const c = p.crouch, walk = p.walk, sit = p.sit ?? 0, sk = p.sitKnee ?? Math.PI / 2;
    // bassin : plus bas quand il s'accroupit, balancé quand il marche, posé quand il est assis
    const stand = 0.95 - 0.32 * c + (walk != null ? Math.abs(Math.sin(walk)) * 0.04 : Math.sin(p.t * 1.7) * 0.008);
    this.hips.position.y = stand * (1 - sit) + 0.1 * sit;
    this.hips.rotation.set(0, 0, p.lean * 0.35);
    this.spine.rotation.set(-p.bend * 0.6 - c * 0.25, 0, p.lean * 0.4);
    this.chest.rotation.set(-p.bend * 0.4, walk != null ? Math.sin(walk) * 0.15 : 0, p.lean * 0.25 + Math.sin(p.t * 1.3) * 0.015);
    this.neck.rotation.set(p.bend * 0.5 + c * 0.2 + (p.nod ?? 0) * 0.5, p.look, -p.lean * 0.5);
    this.head.rotation.x = (p.nod ?? 0) * 0.5;
    // jambes : genoux fléchis vers l'avant (amortissent la houle), pas de marche ; assis : cuisses à l'horizontale
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1, ph = walk != null ? Math.sin(walk + (i ? Math.PI : 0)) : 0;
      const knee = 0.25 + c * 1.3 + (walk != null ? Math.max(0, -ph) * 0.6 : 0);
      const thS = knee * 0.55 + ph * 0.45 + p.bend * 0.2, knS = -knee;
      const thX = thS * (1 - sit) + (Math.PI / 2 + Math.sin(p.t * 1.1 + i) * 0.03) * sit, knX = knS * (1 - sit) - sk * sit;
      this.th[i].rotation.set(thX, 0, (-p.lean * 0.3 + s * 0.06) * (1 - sit) + s * 0.1 * sit);
      this.kn[i].rotation.set(knX, 0, 0);
      this.ft[i].rotation.set(-(thX + knX) * 0.85, 0, 0);
    }
    this.root.updateMatrixWorld(true);
    this.reach(0, p.handL, -1, walk != null ? Math.sin(walk) * 0.5 : 0.1);
    this.reach(1, p.handR, 1, walk != null ? -Math.sin(walk) * 0.5 : 0.1);
  }
}
