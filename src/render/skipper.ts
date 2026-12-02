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
  for (const [mt, list] of by) {
    const merged = mergeGeometries(list, false);
    if (!merged) continue;
    const o = new T.Mesh(merged, mt); o.castShadow = true; g.add(o);
  }
}
const CAP = (r: number, l: number) => new T.CapsuleGeometry(r, l, 4, 12);
const SPH = (r: number, w = 16, h = 12) => new T.SphereGeometry(r, w, h);

export class Skipper {
  readonly root = new T.Group();
  private hips = new T.Group(); private spine = new T.Group(); private chest = new T.Group(); private neck = new T.Group();
  readonly head = new T.Group();
  private sh: T.Group[] = []; private el: T.Group[] = [];
  private th: T.Group[] = []; private kn: T.Group[] = []; private ft: T.Group[] = [];
  private v = new T.Vector3(); private w = new T.Vector3(); private m = new T.Matrix4(); private q = new T.Quaternion();
  private ax = new T.Vector3(); private ay = new T.Vector3(); private az = new T.Vector3();

  /**
   * col : couleur de l'équipe (veste) ; v : numéro de l'équipier, qui fait varier visage, cheveux et couvre-chef.
   */
  constructor(col: string, v = 0) {
    const tones = ['#e2b08a', '#c58b64', '#8f5d3e', '#f0c9a8', '#a8714d'], hairs = ['#2b1d14', '#6b4423', '#d6b06a', '#141414', '#8a3b1c'];
    const skin = mat(tones[v % tones.length], 0.65), hair = mat(hairs[(v * 3 + 1) % hairs.length], 0.9);
    const jacket = mat(col, 0.55), panel = mat(shade(col, -0.45), 0.6), light = mat(shade(col, 0.55), 0.6);
    const pants = mat('#1b2631', 0.85), pad = mat('#3b4752', 0.8), boot = mat('#2b3035', 0.55), sole = mat('#e9ecee', 0.6);
    const glove = mat('#22272c', 0.75), strap = mat('#30363c', 0.7), vestM = mat('#2a3036', 0.6), accent = mat('#ff6a1f', 0.6);
    const glass = mat('#0d1418', 0.08, 0.6), white = mat('#f3f4f2', 0.5);
    this.root.add(this.hips); this.hips.position.y = 0.95;
    // --- bassin : salopette, ceinture du gilet ---
    bake(this.hips, [
      [CAP(0.16, 0.14), pants, [0, -0.01, 0], [0, 0, Math.PI / 2], [1, 1, 0.78]],
      [new T.TorusGeometry(0.15, 0.022, 6, 18), strap, [0, 0.07, 0], [Math.PI / 2, 0, 0], [1.05, 0.8, 1]],
    ]);
    for (const s of [-1, 1]) {
      const th = new T.Group(); th.position.set(s * 0.1, -0.04, 0); this.hips.add(th);
      bake(th, [[CAP(0.088, THIGH - 0.13), pants, [0, -THIGH / 2, 0], [0, 0, 0], [1, 1, 1.05]]]);
      const kn = new T.Group(); kn.position.y = -THIGH; th.add(kn);
      bake(kn, [
        [CAP(0.072, SHIN - 0.13), pants, [0, -SHIN / 2, 0]],
        [new T.BoxGeometry(0.11, 0.15, 0.05), pad, [0, -0.06, -0.07], [0.1, 0, 0]], // genouillère
        [new T.CylinderGeometry(0.075, 0.07, 0.14, 12), boot, [0, -SHIN + 0.07, 0]], // tige de botte
      ]);
      const ft = new T.Group(); ft.position.y = -SHIN; kn.add(ft);
      bake(ft, [
        [CAP(0.058, 0.17), boot, [0, -0.015, -0.05], [Math.PI / 2, 0, 0], [1, 1, 0.75]],
        [new T.BoxGeometry(0.115, 0.02, 0.28), sole, [0, -0.06, -0.05]],
      ]);
      this.th.push(th); this.kn.push(kn); this.ft.push(ft);
    }
    // --- tronc : veste de quart à panneaux sombres, gilet gonflable à sangles ---
    this.hips.add(this.spine); this.spine.position.y = 0.08;
    bake(this.spine, [
      [CAP(0.165, 0.2), jacket, [0, 0.15, 0], [0, 0, 0], [1.05, 1, 0.82]],
    ]);
    this.spine.add(this.chest); this.chest.position.y = 0.3;
    {
      const P: Piece[] = [
        [CAP(0.19, 0.15), jacket, [0, 0.05, 0], [0, 0, 0], [1.13, 1, 0.82]],
        [new T.BoxGeometry(0.012, 0.32, 0.01), panel, [0, 0.06, -0.158]], // fermeture éclair
        [new T.CylinderGeometry(0.105, 0.125, 0.11, 14, 1, true), panel, [0, 0.245, 0]], // col montant
        [CAP(0.055, 0.2), vestM, [0, 0.215, 0.05], [0, 0, Math.PI / 2], [1, 1, 1.2]], // gilet gonflable autour du cou
        [new T.BoxGeometry(0.21, 0.015, 0.012), accent, [0, 0.2, -0.105]], // liseré du gilet
      ];
      for (const sx of [-1, 1]) {
        P.push([new T.BoxGeometry(0.05, 0.36, 0.02), strap, [sx * 0.09, 0.05, -0.16], [0.08, 0, 0]]); // sangles devant
        P.push([new T.BoxGeometry(0.05, 0.3, 0.02), strap, [sx * 0.09, 0.06, 0.15], [-0.08, 0, 0]]);  // et dans le dos
        P.push([SPH(0.085, 12, 10), jacket, [sx * 0.21, 0.15, 0], [0, 0, 0], [1, 0.9, 1]]); // épaules
        P.push([new T.BoxGeometry(0.06, 0.012, 0.012), light, [sx * 0.12, -0.02, -0.162]]); // bande réfléchissante
        P.push([new T.BoxGeometry(0.02, 0.3, 0.12), panel, [sx * 0.205, 0.0, 0.0]]); // flanc sombre
      }
      bake(this.chest, P);
    }
    // --- cou, tête : visage, oreilles, cheveux, casquette ou bonnet, lunettes ---
    this.chest.add(this.neck); this.neck.position.y = 0.27;
    bake(this.neck, [[new T.CylinderGeometry(0.048, 0.055, 0.1, 10), skin, [0, 0.03, 0]]]);
    this.neck.add(this.head); this.head.position.y = 0.11;
    {
      const capCol = v % 3 === 0 ? col : v % 3 === 1 ? '#f2f2ee' : '#1f2a36';
      const capM = mat(capCol, 0.7);
      const P: Piece[] = [
        [SPH(0.102, 18, 14), skin, [0, 0, 0], [0, 0, 0], [0.95, 1.12, 1.05]],
        [SPH(0.07, 12, 10), skin, [0, -0.06, -0.035], [0, 0, 0], [1.05, 0.75, 1]], // mâchoire
        [new T.ConeGeometry(0.018, 0.045, 8), skin, [0, -0.01, -0.112], [-Math.PI / 2 + 0.25, 0, 0]], // nez
        [new T.CylinderGeometry(0.113, 0.11, 0.028, 16, 1, true, Math.PI - 0.95, 1.9), glass, [0, 0.022, 0.004], [0, 0, 0], [0.97, 1, 1.04]], // lunettes enveloppantes
        [SPH(0.026, 8, 6), skin, [-0.098, 0.0, 0.0], [0, 0, 0], [0.5, 1, 0.8]], [SPH(0.026, 8, 6), skin, [0.098, 0.0, 0.0], [0, 0, 0], [0.5, 1, 0.8]], // oreilles
        [SPH(0.106, 16, 10, ), hair, [0, 0.0, 0.018], [0, 0, 0], [0.98, 1.0, 1.02]], // cheveux (arrière du crâne)
      ];
      if (v % 4 === 3) {
        // bonnet
        P.push([new T.SphereGeometry(0.112, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), capM, [0, 0.025, 0.005]]);
        P.push([new T.CylinderGeometry(0.112, 0.112, 0.035, 16, 1, true), mat(shade(capCol, -0.3), 0.8), [0, 0.035, 0.005]]);
      } else {
        // casquette à visière
        P.push([new T.SphereGeometry(0.11, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), capM, [0, 0.035, 0.005]]);
        P.push([new T.CylinderGeometry(0.075, 0.075, 0.008, 16, 1, false, -Math.PI / 2 - 1.1, 2.2), capM, [0, 0.04, -0.07], [0.12, 0, 0], [1.1, 1, 1.25]]);
        P.push([SPH(0.012, 6, 4), white, [0, 0.145, 0.005]]);
      }
      bake(this.head, P);
    }
    // --- bras : manches, poignets sombres, gants ---
    for (const s of [-1, 1]) {
      const sh = new T.Group(); sh.position.set(s * 0.235, 0.15, 0); this.chest.add(sh);
      bake(sh, [[CAP(0.064, UP - 0.1), jacket, [0, -UP / 2, 0]], [new T.BoxGeometry(0.012, UP * 0.8, 0.02), panel, [s * 0.055, -UP / 2, 0]]]);
      const el = new T.Group(); el.position.y = -UP; sh.add(el);
      bake(el, [
        [CAP(0.055, FORE - 0.1), jacket, [0, -FORE / 2, 0]],
        [new T.CylinderGeometry(0.052, 0.052, 0.05, 10), panel, [0, -FORE + 0.04, 0]], // poignet
        [new T.BoxGeometry(0.07, 0.085, 0.035), glove, [0, -FORE - 0.035, 0]], // paume
        [CAP(0.014, 0.035), glove, [s * -0.035, -FORE - 0.02, -0.02], [0.4, 0, s * 0.5]], // pouce
        [new T.BoxGeometry(0.066, 0.04, 0.03), glove, [0, -FORE - 0.085, -0.008], [0.5, 0, 0]], // doigts repliés
      ]);
      this.sh.push(sh); this.el.push(el);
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
    this.neck.rotation.set(p.bend * 0.5 + c * 0.2, p.look, -p.lean * 0.5);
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
