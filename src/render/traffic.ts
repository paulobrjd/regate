// Vie du plan d'eau : voiliers de croisière qui tirent leurs bords, vedettes, chalutier et ses mouettes, ferry,
// kitesurfeurs, baleine, fous de Bassan qui plongent, rochers où la mer brise, bouées cardinales, casiers.
import * as T from 'three';
import { ISLANDS, shoreR, islandHeight } from '../physics/world';
import { makeRng, norm, TAU, clamp } from '../util/math';
import type { Game } from '../game/game';
import type { Venue } from '../game/venue';
import type { Boat } from '../physics/boat';
import { Trail, type WakeSrc } from './wakefx';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const flatM = new Map<number, T.MeshStandardMaterial>();
/**
 * Fusionne les maillages fixes d'un groupe en un seul (couleurs par sommet) : un appel de dessin au lieu de dix.
 * Les objets de `keep` (pièces animées) restent à part.
 */
function flatten(g: T.Object3D, keep: T.Object3D[] = []): void {
  g.updateMatrixWorld(true);
  const inv = new T.Matrix4().copy(g.matrixWorld).invert(), list: T.BufferGeometry[] = [], drop: T.Mesh[] = [];
  const skip = new Set<T.Object3D>(); for (const k of keep) k.traverse(o => skip.add(o));
  g.traverse(o => {
    const m = o as T.Mesh; if (!m.isMesh || skip.has(m) || (m as unknown as T.InstancedMesh).isInstancedMesh) return;
    const src = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    for (const k of Object.keys(src.attributes)) if (k !== 'position' && k !== 'normal') src.deleteAttribute(k);
    src.applyMatrix4(new T.Matrix4().multiplyMatrices(inv, m.matrixWorld));
    const c = ((m.material as T.MeshStandardMaterial).color ?? new T.Color('#fff')), n = src.attributes.position.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
    src.setAttribute('color', new T.BufferAttribute(col, 3)); list.push(src); drop.push(m);
  });
  if (list.length < 2) return;
  for (const m of drop) m.parent?.remove(m);
  const geo = mergeGeometries(list, false); if (!geo) return;
  const r = 0.5, mat = flatM.get(r) ?? (flatM.set(r, new T.MeshStandardMaterial({ vertexColors: true, roughness: r })).get(r)!);
  g.add(new T.Mesh(geo, mat));
}

const std = (color: string, rough = 0.7, metal = 0) => new T.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
const D = Math.PI / 180;
type Splash = (x: number, y: number, z: number, n: number, up?: number) => void;

/** Coque de bateau (plan en goutte d'eau extrudé, étrave pointue vers -z). */
function hullGeo(L: number, B: number, H: number, sheer = 0.25): T.BufferGeometry {
  const s = new T.Shape(), l = L / 2, b = B / 2;
  s.moveTo(0, -l); s.bezierCurveTo(b * 0.9, -l * 0.55, b, -l * 0.1, b, l * 0.35); s.lineTo(b * 0.86, l); s.lineTo(-b * 0.86, l); s.lineTo(-b, l * 0.35); s.bezierCurveTo(-b, -l * 0.1, -b * 0.9, -l * 0.55, 0, -l);
  const g = new T.ExtrudeGeometry(s, { depth: H, bevelEnabled: true, bevelSize: Math.min(0.25, B * 0.05), bevelThickness: Math.min(0.25, B * 0.05), bevelSegments: 2, curveSegments: 10 });
  g.rotateX(-Math.PI / 2); g.translate(0, -H * 0.55, 0);
  // tonture : l'étrave remonte, la coque s'affine vers le bas
  const p = g.attributes.position as T.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const z = p.getZ(i), y = p.getY(i), f = clamp(-z / l, 0, 1);
    if (y > 0) p.setY(i, y + f * f * H * sheer);
    else p.setX(i, p.getX(i) * (0.55 + 0.45 * clamp(1 + y / H, 0, 1)));
  }
  g.computeVertexNormals();
  return g;
}

/** Voile triangulaire creusée : guindant sur l'axe y (x = 0), bordure vers +z (l'arrière). */
function sailGeo(foot: number, h: number, camber: number, roach = 0): T.BufferGeometry {
  const NU = 6, NV = 8, pos: number[] = [], idx: number[] = [];
  for (let j = 0; j <= NV; j++) {
    const v = j / NV, chord = foot * (1 - v) + roach * Math.sin(v * Math.PI) * foot * 0.15;
    for (let i = 0; i <= NU; i++) { const u = i / NU; pos.push(Math.sin(u * Math.PI) * camber * chord, v * h, u * chord); }
  }
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) { const a = j * (NU + 1) + i, b = a + 1, c = a + NU + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

interface Mover { g: T.Group; x: number; z: number; h: number; v: number; trail: Trail; L: number; B: number; k: number; hull: T.Object3D }
interface Yacht extends Mover { twa: number; tackT: number; boom: T.Group; jib: T.Mesh; spi: T.Mesh; heel: number; sz: number }
interface Motor extends Mover { tx: number; tz: number; vmax: number }
interface Kite extends Mover { kite: T.Group; lines: T.LineSegments; jump: number; dir: number; ax: number; az: number; bx: number; bz: number; jy: number }
interface Gannet { g: T.Group; x: number; z: number; y: number; t: number; vy: number; dove: boolean }

export class Traffic {
  private yachts: Yacht[] = []; private motors: Motor[] = []; private kites: Kite[] = [];
  private trawler: Mover | null = null; private trawlGulls: T.Group[] = [];
  private ferry: Mover | null = null; private ferryA = 0;
  private whale = new T.Group(); private whaleT = 40; private whaleOn = -1; private whaleX = 0; private whaleZ = 0; private whaleH = 0; private whaleSp = 0;
  private gannets: Gannet[] = []; private gannetT = 15;
  private static_ = new T.Group();
  private floats: { m: T.InstancedMesh; p: { x: number; z: number; s: number }[] } | null = null;
  private reefs: { x: number; z: number; r: number; t: number }[] = [];
  private venue: Venue | null = null; private sea = true;
  private mtx = new T.Matrix4(); private q = new T.Quaternion(); private e = new T.Euler(); private v3 = new T.Vector3(); private one = new T.Vector3(1, 1, 1);

  constructor(private scene: T.Scene, private splash: Splash, private hf: (x: number, z: number) => number) {
    const rng = makeRng(808);
    scene.add(this.static_);
    for (let i = 0; i < 16; i++) this.yachts.push(this.mkYacht(rng, i));
    for (let i = 0; i < 4; i++) this.motors.push(this.mkMotor(rng, i));
    this.trawler = this.mkTrawler();
    this.ferry = this.mkFerry();
    for (let i = 0; i < 3; i++) this.kites.push(this.mkKite(rng, i));
    this.mkWhale();
    for (let i = 0; i < 4; i++) this.gannets.push(this.mkGannet());
  }

  private wh(x: number, z: number): number { return this.hf(x, z); }

  /** Dans (ou trop près d')une île ? */
  private land(x: number, z: number, k = 1.25): boolean {
    for (const isl of ISLANDS) { const dx = x - isl.x, dz = z - isl.y, d = Math.hypot(dx, dz); if (d < shoreR(isl, Math.atan2(dz, dx)) * k + 40) return true; }
    return false;
  }
  /** Cap pour s'écarter de l'île la plus proche (ou null si le large est dégagé). */
  private avoid(x: number, z: number, h: number, look: number): number | null {
    const ax = x + Math.sin(h) * look, az = z - Math.cos(h) * look;
    for (const isl of ISLANDS) {
      const dx = ax - isl.x, dz = az - isl.y, d = Math.hypot(dx, dz), R = shoreR(isl, Math.atan2(dz, dx)) * 1.2 + 60;
      if (d < R) { const away = Math.atan2(x - isl.x, -(z - isl.y)); return away; }
    }
    return null;
  }
  private spawn(m: Mover, cx: number, cz: number, r0: number, r1: number, rng = Math.random): void {
    for (let k = 0; k < 14; k++) {
      const a = rng() * TAU, r = r0 + rng() * (r1 - r0), x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      if (!this.land(x, z)) { m.x = x; m.z = z; m.trail.pts.length = 0; return; }
    }
    m.x = cx + r1; m.z = cz;
  }

  // ---------- construction ----------
  private mkYacht(rng: () => number, i: number): Yacht {
    const sz = 0.75 + rng() * 0.6, L = 11 * sz, B = 3.6 * sz, g = new T.Group(), hull = new T.Group(); g.add(hull);
    const hc = ['#f6f7f8', '#f6f7f8', '#1d2f4a', '#f6f7f8', '#8a1c1c', '#f3efe4', '#0f5257'][i % 7];
    hull.add(new T.Mesh(hullGeo(L, B, 1.5 * sz), std(hc, 0.35)));
    const deck = new T.Mesh(new T.BoxGeometry(B * 0.8, 0.1, L * 0.7), std('#c9b28a', 0.8)); deck.position.set(0, 0.72 * sz, 0.6 * sz); hull.add(deck);
    const cab = new T.Mesh(new T.BoxGeometry(B * 0.55, 0.6 * sz, L * 0.3), std('#f1f2f2', 0.4)); cab.position.set(0, 1.0 * sz, -0.2 * sz); hull.add(cab);
    const win = new T.Mesh(new T.BoxGeometry(B * 0.56, 0.18 * sz, L * 0.22), std('#13212b', 0.1)); win.position.set(0, 1.05 * sz, -0.2 * sz); hull.add(win);
    const H = 15 * sz, mast = new T.Mesh(new T.CylinderGeometry(0.07 * sz, 0.1 * sz, H, 6), std('#d4d8dc', 0.3, 0.6)); mast.position.set(0, H / 2 + 0.7 * sz, -L * 0.08); hull.add(mast);
    const sailM = new T.MeshStandardMaterial({ color: ['#fbfaf5', '#f4efe2', '#fbfaf5', '#e9e6dd'][i % 4], roughness: 0.8, side: T.DoubleSide });
    const boom = new T.Group(); boom.position.set(0, 2.0 * sz, -L * 0.08); hull.add(boom);
    const bm = new T.Mesh(new T.CylinderGeometry(0.06 * sz, 0.06 * sz, L * 0.4, 5), std('#c9ced3', 0.4)); bm.rotation.x = Math.PI / 2; bm.position.z = L * 0.2; boom.add(bm);
    const main = new T.Mesh(sailGeo(L * 0.4, H * 0.85, 0.1, 1), sailM); boom.add(main);
    const jib = new T.Mesh(sailGeo(L * 0.42, H * 0.8, 0.12), sailM); jib.position.set(0, 0.9 * sz, -L * 0.48); hull.add(jib);
    const spiC = ['#e63946', '#1d6fd1', '#f4a261', '#2a9d8f', '#ffd23f', '#7b2cbf'][i % 6];
    const spi = new T.Mesh(sailGeo(L * 0.6, H * 0.85, 0.35, 0.5), new T.MeshStandardMaterial({ color: spiC, roughness: 0.7, side: T.DoubleSide })); spi.position.set(0, 1 * sz, -L * 0.62); spi.visible = false; hull.add(spi);
    flatten(hull, [boom, jib, spi]); flatten(boom);
    this.scene.add(g);
    const y: Yacht = { g, hull, x: 0, z: 0, h: 0, v: 0, trail: new Trail(0.4, 28), L, B, k: 0.7, twa: (rng() < 0.5 ? -1 : 1) * (55 + rng() * 100) * D, tackT: 30 + rng() * 120, boom, jib, spi, heel: 0, sz };
    this.spawn(y, 0, -1500, 350, 2600, rng);
    return y;
  }

  private mkMotor(rng: () => number, i: number): Motor {
    const big = i === 0, L = big ? 13 : 6.5 + rng() * 2, B = L * 0.36, g = new T.Group(), hull = new T.Group(); g.add(hull);
    const hc = ['#ffffff', '#ff6a1f', '#1f2d3a', '#e9ecef'][i % 4];
    hull.add(new T.Mesh(hullGeo(L, B, big ? 1.8 : 0.9, 0.35), std(hc, 0.3)));
    if (!big) { // semi-rigide : boudins gris, console, moteur
      for (const sx of [-1, 1]) { const tube = new T.Mesh(new T.CapsuleGeometry(0.28, L * 0.62, 4, 8), std('#3b4148', 0.6)); tube.rotation.x = Math.PI / 2; tube.position.set(sx * B * 0.46, 0.35, 0.3); hull.add(tube); }
      const con = new T.Mesh(new T.BoxGeometry(0.8, 0.9, 0.7), std('#dfe3e6', 0.4)); con.position.set(0, 0.9, 0.2); hull.add(con);
      const eng = new T.Mesh(new T.BoxGeometry(0.5, 0.9, 0.5), std('#20262c', 0.4)); eng.position.set(0, 0.6, L * 0.5); hull.add(eng);
      for (let k = 0; k < 2; k++) { const p = new T.Mesh(new T.CapsuleGeometry(0.22, 0.6, 3, 6), std(['#ffd23f', '#e63946'][k], 0.8)); p.position.set((k - 0.5) * 0.5, 1.35, 0.6 + k * 0.1); hull.add(p); }
    } else { // vedette à cabine
      const cab = new T.Mesh(new T.BoxGeometry(B * 0.8, 1.6, L * 0.45), std('#f3f4f5', 0.3)); cab.position.set(0, 1.6, -0.6); hull.add(cab);
      const win = new T.Mesh(new T.BoxGeometry(B * 0.82, 0.55, L * 0.38), std('#0f1d27', 0.05)); win.position.set(0, 1.9, -0.6); hull.add(win);
      const fly = new T.Mesh(new T.BoxGeometry(B * 0.7, 0.1, L * 0.3), std('#1f2d3a', 0.5)); fly.position.set(0, 2.9, -0.4); hull.add(fly);
    }
    flatten(hull);
    this.scene.add(g);
    const m: Motor = { g, hull, x: 0, z: 0, h: rng() * TAU, v: 0, trail: new Trail(0.3, 24), L, B, k: 1.7, tx: 0, tz: 0, vmax: big ? 11 : 13 + rng() * 5 };
    this.spawn(m, 0, -1200, 500, 2500, rng); m.tx = m.x; m.tz = m.z;
    return m;
  }

  private mkTrawler(): Mover {
    const L = 22, B = 6.5, g = new T.Group(), hull = new T.Group(); g.add(hull);
    hull.add(new T.Mesh(hullGeo(L, B, 3, 0.5), std('#1f4e79', 0.6)));
    const band = new T.Mesh(new T.BoxGeometry(B * 0.92, 0.5, L * 0.86), std('#c0392b', 0.7)); band.position.set(0, -0.9, 0.6); hull.add(band);
    const wh = new T.Mesh(new T.BoxGeometry(4.2, 3, 5), std('#f2f2ee', 0.5)); wh.position.set(0, 2.6, -3); hull.add(wh);
    const win = new T.Mesh(new T.BoxGeometry(4.25, 0.8, 5.05), std('#13212b', 0.1)); win.position.set(0, 3.3, -3); hull.add(win);
    const gant = new T.Mesh(new T.BoxGeometry(5.5, 0.3, 0.3), std('#e67e22', 0.6)); gant.position.set(0, 6.5, 7); hull.add(gant);
    for (const sx of [-1, 1]) { const leg = new T.Mesh(new T.CylinderGeometry(0.15, 0.15, 5.5, 6), std('#e67e22', 0.6)); leg.position.set(sx * 2.6, 3.8, 7); hull.add(leg); }
    const mast = new T.Mesh(new T.CylinderGeometry(0.12, 0.15, 9, 6), std('#dfe3e6', 0.5)); mast.position.set(0, 6, -4.5); hull.add(mast);
    for (const sx of [-1, 1]) { const tan = new T.Mesh(new T.CylinderGeometry(0.08, 0.1, 10, 5), std('#c9ced3', 0.5)); tan.position.set(sx * 4.5, 5, -1); tan.rotation.z = sx * 0.9; hull.add(tan); }
    const drum = new T.Mesh(new T.CylinderGeometry(0.9, 0.9, 3.5, 12), std('#2e7d32', 0.8)); drum.rotation.z = Math.PI / 2; drum.position.set(0, 2.2, 8.5); hull.add(drum);
    flatten(hull);
    this.scene.add(g);
    // nuée de mouettes qui suit le chalutier
    const white = std('#f5f6f6', 0.8), grey = std('#8f989d', 0.8), wing = new T.BoxGeometry(0.9, 0.04, 0.3); wing.translate(0.45, 0, 0);
    for (let i = 0; i < 16; i++) {
      const b = new T.Group(); const body = new T.Mesh(new T.CapsuleGeometry(0.12, 0.45, 4, 6), white); body.rotation.x = Math.PI / 2; b.add(body);
      const wl = new T.Mesh(wing, grey), wr = new T.Mesh(wing, grey); wr.scale.x = -1; b.add(wl, wr); b.userData = { wl, wr, a: Math.random() * TAU, r: 8 + Math.random() * 22, y: 6 + Math.random() * 16, w: (0.4 + Math.random() * 0.6) * (Math.random() < 0.5 ? 1 : -1), ph: Math.random() * TAU };
      this.scene.add(b); this.trawlGulls.push(b);
    }
    const t: Mover = { g, hull, x: 0, z: 0, h: 1.2, v: 3, trail: new Trail(0.5, 34), L, B, k: 1.2 };
    this.spawn(t, 0, -1500, 1200, 2600);
    return t;
  }

  private mkFerry(): Mover {
    const L = 95, B = 18, g = new T.Group(), hull = new T.Group(); g.add(hull);
    hull.add(new T.Mesh(hullGeo(L, B, 9, 0.2), std('#f4f5f6', 0.4)));
    const band = new T.Mesh(new T.BoxGeometry(B * 0.97, 1.6, L * 0.8), std('#1f4fa3', 0.5)); band.position.set(0, 1.2, 4); hull.add(band);
    for (let k = 0; k < 3; k++) {
      const d = new T.Mesh(new T.BoxGeometry(B * (0.86 - k * 0.1), 3, L * (0.62 - k * 0.12)), std('#ffffff', 0.4)); d.position.set(0, 6.5 + k * 3, 8 + k * 2); hull.add(d);
      const w = new T.Mesh(new T.BoxGeometry(B * (0.87 - k * 0.1), 0.9, L * (0.6 - k * 0.12)), std('#13212b', 0.1)); w.position.set(0, 6.8 + k * 3, 8 + k * 2); hull.add(w);
    }
    for (const sx of [-1, 1]) { const f = new T.Mesh(new T.BoxGeometry(2.4, 6, 4.5), std('#1f4fa3', 0.5)); f.position.set(sx * 3.2, 17.5, 22); hull.add(f); const top = new T.Mesh(new T.BoxGeometry(2.5, 1.2, 4.6), std('#c0392b', 0.5)); top.position.set(sx * 3.2, 21, 22); hull.add(top); }
    const bridge = new T.Mesh(new T.BoxGeometry(B * 1.05, 2.4, 4), std('#ffffff', 0.4)); bridge.position.set(0, 15.5, -8); hull.add(bridge);
    flatten(hull);
    this.scene.add(g);
    return { g, hull, x: 0, z: 0, h: 0, v: 9, trail: new Trail(0.6, 40), L, B, k: 1.5 };
  }

  private mkKite(rng: () => number, i: number): Kite {
    const g = new T.Group(), hull = new T.Group(); g.add(hull);
    const board = new T.Mesh(new T.BoxGeometry(0.45, 0.06, 1.5), std(['#ff6a1f', '#1d6fd1', '#ffd23f'][i], 0.4)); hull.add(board);
    const suit = std('#15191d', 0.7), skin = std('#d8a27f', 0.7);
    const legs = new T.Mesh(new T.CylinderGeometry(0.12, 0.15, 0.9, 6), suit); legs.position.set(0, 0.5, 0); legs.rotation.x = 0.25; hull.add(legs);
    const torso = new T.Mesh(new T.CapsuleGeometry(0.2, 0.5, 4, 8), suit); torso.position.set(0, 1.25, 0.1); torso.rotation.z = 0.5; hull.add(torso);
    const head = new T.Mesh(new T.SphereGeometry(0.13, 10, 8), skin); head.position.set(-0.25, 1.75, 0.1); hull.add(head);
    const kite = new T.Group(); this.scene.add(kite);
    const kc = ['#e63946', '#2a9d8f', '#7b2cbf'][i];
    const canopy = new T.Mesh(new T.TorusGeometry(5, 0.9, 6, 18, Math.PI * 0.85), new T.MeshStandardMaterial({ color: kc, roughness: 0.6, side: T.DoubleSide }));
    canopy.rotation.z = Math.PI * 0.075; canopy.scale.set(1, 1, 0.35); kite.add(canopy);
    const lg = new T.BufferGeometry(); lg.setAttribute('position', new T.Float32BufferAttribute(new Float32Array(12), 3));
    const lines = new T.LineSegments(lg, new T.LineBasicMaterial({ color: '#2b2b2b', transparent: true, opacity: 0.6 })); lines.frustumCulled = false; this.scene.add(lines);
    flatten(hull);
    this.scene.add(g);
    return { g, hull, kite, lines, x: 0, z: 0, h: 0, v: 9, trail: new Trail(0.3, 14), L: 1.6, B: 0.6, k: 0.9, jump: 0, dir: 1, ax: 0, az: 0, bx: 0, bz: 0, jy: 0 };
  }

  private mkWhale(): void {
    const w = this.whale, skin = std('#2f3a44', 0.4), belly = std('#9aa6ad', 0.6);
    const body = new T.Mesh(new T.CapsuleGeometry(1.7, 9, 8, 16), skin); body.rotation.x = Math.PI / 2; body.scale.set(1, 0.85, 1); w.add(body);
    const bel = new T.Mesh(new T.CapsuleGeometry(1.4, 7, 6, 12), belly); bel.rotation.x = Math.PI / 2; bel.position.y = -0.7; w.add(bel);
    const fin = new T.Mesh(new T.ConeGeometry(0.4, 1.2, 5), skin); fin.position.set(0, 1.5, 2.8); fin.rotation.x = 0.6; w.add(fin);
    const fl = new T.Group(); fl.position.set(0, 0, 6.6); w.add(fl);
    const fluke = new T.Mesh(new T.ConeGeometry(2.6, 1.6, 3), skin); fluke.rotation.set(Math.PI / 2, 0, 0); fluke.scale.set(1.6, 1, 0.2); fluke.position.z = 0.9; fl.add(fluke);
    w.userData.fl = fl; w.visible = false; this.scene.add(w);
  }

  private mkGannet(): Gannet {
    const g = new T.Group(), white = std('#fbfbf8', 0.7), dark = std('#1d1d1d', 0.7);
    const body = new T.Mesh(new T.CapsuleGeometry(0.15, 0.6, 4, 8), white); body.rotation.x = Math.PI / 2; g.add(body);
    const head = new T.Mesh(new T.SphereGeometry(0.11, 8, 6), std('#f1dfa5', 0.7)); head.position.z = -0.45; g.add(head);
    const wing = new T.BoxGeometry(0.9, 0.03, 0.25); wing.translate(0.45, 0, 0);
    const wl = new T.Mesh(wing, white), wr = new T.Mesh(wing, white); wr.scale.x = -1; g.add(wl, wr);
    for (const w of [wl, wr]) { const tip = new T.Mesh(new T.BoxGeometry(0.25, 0.035, 0.24), dark); tip.position.x = 0.85; w.add(tip); }
    g.userData = { wl, wr }; g.visible = false; this.scene.add(g);
    return { g, x: 0, z: 0, y: 30, t: 0, vy: 0, dove: false };
  }

  // ---------- décor fixe propre au plan d'eau ----------
  setVenue(v: Venue): void {
    if (this.venue === v) return;
    this.venue = v; this.sea = !v.decor.mountains;
    for (const c of [...this.static_.children]) { this.static_.remove(c); c.traverse(o => { const m = o as T.Mesh; if (m.geometry) m.geometry.dispose(); }); }
    this.reefs = []; this.floats = null;
    const rng = makeRng(4242 + v.id.length * 7);
    this.rocks(rng);
    if (this.sea) { this.cardinals(rng); this.potFloats(rng); }
    if (this.trawler) { this.trawler.g.visible = this.sea; for (const b of this.trawlGulls) b.visible = this.sea; }
    if (this.ferry) this.ferry.g.visible = this.sea;
    for (const k of this.kites) { k.g.visible = k.kite.visible = k.lines.visible = this.sea; this.placeKite(k, rng); }
    for (const y of this.yachts) this.spawn(y, 0, -1500, 350, 2600, rng);
    for (const m of this.motors) { this.spawn(m, 0, -1200, 500, 2500, rng); m.tx = m.x; m.tz = m.z; }
    if (this.trawler) this.spawn(this.trawler, 0, -1500, 1200, 2600, rng);
    this.ferryA = rng() * 2;
  }

  /** Rochers au pied des îles et quelques cailloux isolés au large, où la houle vient briser. */
  private rocks(rng: () => number): void {
    const list: { x: number; y: number; z: number; s: number; r: number }[] = [];
    for (const isl of ISLANDS) {
      const n = Math.min(80, Math.round(isl.r / 12));
      for (let i = 0; i < n; i++) {
        const th = rng() * TAU, R = shoreR(isl, th) * (0.99 + rng() * 0.09), s = 2 + rng() * rng() * 9;
        list.push({ x: isl.x + Math.cos(th) * R, y: -s * 0.35, z: isl.y + Math.sin(th) * R, s, r: rng() * TAU });
      }
      const nr = this.sea ? 3 : 1;
      for (let i = 0; i < nr; i++) {
        const th = rng() * TAU, R = shoreR(isl, th) * (1.18 + rng() * 0.3), cx = isl.x + Math.cos(th) * R, cz = isl.y + Math.sin(th) * R;
        for (let k = 0; k < 5; k++) { const s = 2 + rng() * 5; list.push({ x: cx + (rng() - 0.5) * 18, y: -s * 0.45, z: cz + (rng() - 0.5) * 18, s, r: rng() * TAU }); }
        this.reefs.push({ x: cx, z: cz, r: 12, t: rng() * 5 });
      }
    }
    const geo = new T.DodecahedronGeometry(1, 0);
    { const p = geo.attributes.position as T.BufferAttribute, r2 = makeRng(5); for (let i = 0; i < p.count; i++) { const k = 0.8 + r2() * 0.35; p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.75, p.getZ(i) * k); } geo.computeVertexNormals(); }
    const M = new T.InstancedMesh(geo, std('#ffffff', 0.95), list.length), c = new T.Color();
    list.forEach((o, i) => {
      this.mtx.compose(this.v3.set(o.x, o.y, o.z), this.q.setFromEuler(this.e.set(rng() * 0.5, o.r, rng() * 0.5)), new T.Vector3(o.s * (0.8 + rng() * 0.5), o.s, o.s * (0.8 + rng() * 0.5)));
      M.setMatrixAt(i, this.mtx); c.setHSL(0.08 + rng() * 0.04, 0.08 + rng() * 0.08, 0.3 + rng() * 0.2); M.setColorAt(i, c);
    });
    this.static_.add(M);
  }

  /** Bouées cardinales (jaune et noir, voyants en cônes) qui balisent les dangers autour des îles. */
  private cardinals(rng: () => number): void {
    const yel = std('#f2c230', 0.5), blk = std('#1b1b1b', 0.5);
    const kinds: [number, number][] = [[1, 1], [-1, -1], [1, -1], [-1, 1]]; // N, S, E, W : sens des deux cônes
    for (const isl of ISLANDS) {
      if (isl.r < 120) continue;
      for (let k = 0; k < 2; k++) {
        const th = Math.atan2(-isl.y, -isl.x) + (k ? 0.9 : -0.9) + (rng() - 0.5) * 0.3, R = shoreR(isl, th) * 1.32 + 30;
        const x = isl.x + Math.cos(th) * R, z = isl.y + Math.sin(th) * R;
        const g = new T.Group(); g.position.set(x, 0, z);
        const kind = kinds[Math.floor(rng() * 4)];
        const base = new T.Mesh(new T.CylinderGeometry(1.4, 1.6, 1.2, 14), blk); base.position.y = 0.2; g.add(base);
        const p1 = new T.Mesh(new T.CylinderGeometry(0.55, 0.8, 2.6, 12), kind[0] > 0 ? blk : yel); p1.position.y = 2.1; g.add(p1);
        const p2 = new T.Mesh(new T.CylinderGeometry(0.4, 0.55, 2.6, 12), kind[0] > 0 ? yel : blk); p2.position.y = 4.7; g.add(p2);
        const mast = new T.Mesh(new T.CylinderGeometry(0.06, 0.06, 1.6, 6), blk); mast.position.y = 6.7; g.add(mast);
        for (let c = 0; c < 2; c++) { const cone = new T.Mesh(new T.ConeGeometry(0.5, 0.75, 10), blk); cone.position.y = 7.2 + c * 0.85; if ((c ? kind[1] : kind[0]) < 0) cone.rotation.x = Math.PI; g.add(cone); }
        flatten(g); g.userData.bob = rng() * TAU; this.static_.add(g);
      }
    }
  }

  /** Casiers de pêcheurs : petites bouées colorées en lignes près des côtes. */
  private potFloats(rng: () => number): void {
    const p: { x: number; z: number; s: number }[] = [];
    for (const isl of ISLANDS) {
      const lines = Math.min(4, 1 + Math.floor(isl.r / 150));
      for (let l = 0; l < lines; l++) {
        const th = rng() * TAU, R = shoreR(isl, th) * 1.15 + 20 + rng() * 120, x0 = isl.x + Math.cos(th) * R, z0 = isl.y + Math.sin(th) * R, dir = th + Math.PI / 2;
        for (let k = 0; k < 8; k++) p.push({ x: x0 + Math.cos(dir) * k * 22 + (rng() - 0.5) * 6, z: z0 + Math.sin(dir) * k * 22 + (rng() - 0.5) * 6, s: rng() * TAU });
      }
    }
    if (!p.length) return;
    const geo = new T.SphereGeometry(0.42, 7, 5); geo.scale(1, 0.85, 1);
    const M = new T.InstancedMesh(geo, std('#ffffff', 0.5), p.length), c = new T.Color(), cols = ['#ff6a1f', '#ff3b30', '#ffd23f', '#f4f4f4', '#2ecc71'];
    p.forEach((_, i) => { c.set(cols[i % cols.length]); M.setColorAt(i, c); });
    M.frustumCulled = false; this.static_.add(M); this.floats = { m: M, p };
  }

  private placeKite(k: Kite, rng: () => number): void {
    // zone de kite : le long de la plage d'une île, côté plan d'eau
    const isl = ISLANDS.length ? ISLANDS[Math.floor(rng() * ISLANDS.length)] : null;
    if (!isl) { k.g.visible = k.kite.visible = k.lines.visible = false; return; }
    const th = Math.atan2(-isl.y, -isl.x) + (rng() - 0.5) * 1.4, R = shoreR(isl, th) * 1.18 + 80, cx = isl.x + Math.cos(th) * R, cz = isl.y + Math.sin(th) * R, t = th + Math.PI / 2;
    k.ax = cx + Math.cos(t) * 300; k.az = cz + Math.sin(t) * 300; k.bx = cx - Math.cos(t) * 300; k.bz = cz - Math.sin(t) * 300;
    const f = rng(); k.x = k.ax + (k.bx - k.ax) * f; k.z = k.az + (k.bz - k.az) * f; k.dir = rng() < 0.5 ? 1 : -1; k.trail.pts.length = 0;
  }

  // ---------- animation ----------
  /** Sillages du trafic, pour la carte d'écume. */
  wakeSrcs(): WakeSrc[] {
    const out: WakeSrc[] = [];
    const add = (m: Mover | null, v = m?.v ?? 0) => { if (m && m.g.visible) out.push({ trail: m.trail, x: m.x, z: m.z, h: m.h, v, L: m.L, B: m.B, k: m.k }); };
    for (const y of this.yachts) add(y);
    for (const m of this.motors) add(m);
    add(this.trawler); add(this.ferry);
    for (const k of this.kites) if (k.jump <= 0) add(k);
    return out;
  }

  hulls(): { x: number; y: number; z: number; h: number; L: number; B: number }[] {
    const out: { x: number; y: number; z: number; h: number; L: number; B: number }[] = [];
    const add = (m: Mover | null) => { if (m && m.g.visible && m.L > 3) out.push({ x: m.x, y: m.g.position.y + Math.min(1.5, 0.25 + m.L * 0.03), z: m.z, h: m.h, L: m.L, B: m.B }); };
    for (const y of this.yachts) add(y);
    for (const m of this.motors) add(m);
    add(this.trawler); add(this.ferry);
    return out;
  }

  update(g: Game, boats: Boat[], me: Boat, dt: number, rt: number, amp: number): void {
    void amp;
    const wd = g.wind.dir(Math.max(0, g.t)), tws = me.tws;
    const bob = (m: Mover, pitchK = 1, roll = 0) => {
      const fx = Math.sin(m.h), fz = -Math.cos(m.h), hl = m.L * 0.4;
      const yc = this.wh(m.x, m.z), pf = this.wh(m.x + fx * hl, m.z + fz * hl), pb = this.wh(m.x - fx * hl, m.z - fz * hl);
      m.g.position.set(m.x, yc * 0.85, m.z);
      m.g.rotation.set(Math.atan2(pf - pb, 2 * hl) * pitchK, -m.h, roll, 'YXZ');
      m.trail.push(m.x, m.z, m.h, m.v, rt);
    };
    const far = (m: Mover, R: number) => Math.hypot(m.x - me.x, m.z - me.y) > R;
    // voiliers de croisière : ils tirent des bords, abattent sous le vent des îles, et portent le spi au portant
    for (const y of this.yachts) {
      if (far(y, 3200)) this.spawn(y, me.x, me.y, 900, 2400);
      y.tackT -= dt;
      if (y.tackT <= 0) { y.tackT = 50 + Math.random() * 140; y.twa = -Math.sign(y.twa) * (50 + Math.random() * 105) * D; }
      let want = norm(wd + y.twa);
      const av = this.avoid(y.x, y.z, y.h, 160);
      if (av != null) { want = av; const t = norm(want - wd); if (Math.abs(t) < 45 * D) want = norm(wd + Math.sign(t || 1) * 50 * D); }
      const dMe = Math.hypot(y.x - me.x, y.z - me.y); // on ne gêne pas le régatier
      if (dMe < 200) { const away = Math.atan2(y.x - me.x, -(y.z - me.y)), t = norm(away - wd); if (Math.abs(t) > 45 * D) want = away; }
      y.h = norm(y.h + clamp(norm(want - y.h), -0.15 * dt, 0.15 * dt));
      const twa = norm(y.h - wd), a = Math.abs(twa);
      const vt = tws * 0.514444 * (a < 40 * D ? 0.05 : 0.22 + 0.18 * Math.sin(Math.min(a, 140 * D) * 0.9)) * (0.8 + y.sz * 0.3);
      y.v += (vt - y.v) * Math.min(1, dt * 0.3);
      y.x += Math.sin(y.h) * y.v * dt; y.z -= Math.cos(y.h) * y.v * dt;
      const side = twa >= 0 ? 1 : -1, heelT = side * clamp(Math.sin(a) * tws / 60, 0, 0.35) * (a > 150 * D ? 0.3 : 1);
      y.heel += (heelT - y.heel) * Math.min(1, dt * 0.8);
      bob(y, 0.9, -y.heel + Math.sin(rt * 0.8 + y.sz * 9) * 0.03);
      const boomA = clamp((a / D - 25) / 140, 0.05, 1) * 80 * D;
      y.boom.rotation.y = -side * boomA;
      const spi = a > 125 * D && y.sz > 0.95; y.spi.visible = spi; y.jib.visible = !spi;
      y.jib.rotation.y = -side * boomA * 0.6; y.spi.rotation.y = -side * (boomA * 0.9);
    }
    // vedettes : elles filent d'un point à l'autre en brassant beaucoup d'eau
    for (const m of this.motors) {
      if (far(m, 3800)) { this.spawn(m, me.x, me.y, 900, 2500); m.tx = m.x; m.tz = m.z; }
      const d = Math.hypot(m.tx - m.x, m.tz - m.z);
      if (d < 60) {
        for (let k = 0; k < 10; k++) { const a = Math.random() * TAU, r = 300 + Math.random() * 1500; m.tx = me.x + Math.cos(a) * r; m.tz = me.y + Math.sin(a) * r; if (!this.land(m.tx, m.tz, 1.3) && Math.hypot(m.tx - me.x, m.tz - me.y) > 250) break; }
      }
      let want = Math.atan2(m.tx - m.x, -(m.tz - m.z));
      const av = this.avoid(m.x, m.z, m.h, 200); if (av != null) want = av;
      if (Math.hypot(m.x - me.x, m.z - me.y) < 120) want = Math.atan2(m.x - me.x, -(m.z - me.y));
      m.h = norm(m.h + clamp(norm(want - m.h), -0.5 * dt, 0.5 * dt));
      m.v += (m.vmax * (Math.abs(norm(want - m.h)) > 1 ? 0.5 : 1) - m.v) * Math.min(1, dt * 0.4);
      m.x += Math.sin(m.h) * m.v * dt; m.z -= Math.cos(m.h) * m.v * dt;
      bob(m, 0.6, clamp(norm(want - m.h), -0.3, 0.3) * 0.4);
      m.hull.rotation.x = clamp(m.v / m.vmax, 0, 1) * 0.07 + Math.sin(rt * 3 + m.L) * 0.01; // nez levé au déjaugeage
    }
    // chalutier : route lente, et ses mouettes
    const tr = this.trawler;
    if (tr && tr.g.visible) {
      if (far(tr, 4500)) this.spawn(tr, me.x, me.y, 1400, 2800);
      let av = this.avoid(tr.x, tr.z, tr.h, 250);
      if (Math.hypot(tr.x - me.x, tr.z - me.y) < 300) av = Math.atan2(tr.x - me.x, -(tr.z - me.y)); // il laisse passer les régatiers
      if (av != null) tr.h = norm(tr.h + clamp(norm(av - tr.h), -0.12 * dt, 0.12 * dt)); else tr.h = norm(tr.h + Math.sin(rt * 0.02) * 0.01 * dt);
      tr.x += Math.sin(tr.h) * tr.v * dt; tr.z -= Math.cos(tr.h) * tr.v * dt;
      bob(tr, 1.2, Math.sin(rt * 0.7) * 0.05);
      const sx = tr.x - Math.sin(tr.h) * 9, sz = tr.z + Math.cos(tr.h) * 9;
      for (const b of this.trawlGulls) {
        const u = b.userData; u.a += u.w * dt;
        b.position.set(sx + Math.cos(u.a) * u.r, u.y + Math.sin(rt * 0.9 + u.ph) * 2, sz + Math.sin(u.a) * u.r);
        b.rotation.set(0, -(u.a + (u.w > 0 ? 0 : Math.PI)), (u.w > 0 ? -1 : 1) * 0.4, 'YXZ');
        const f = Math.sin(rt * 0.5 + u.ph) > 0.3 ? 0.1 : Math.sin(rt * 10 + u.ph) * 0.7; u.wl.rotation.z = f; u.wr.rotation.z = -f;
      }
    }
    // ferry : traverse au loin, aller et retour
    const fe = this.ferry;
    if (fe && this.sea) {
      const cyc = 2 * 7000 / fe.v, ph = ((rt / cyc + this.ferryA) % 1 + 1) % 1, go = ph < 0.5, f = go ? ph * 2 : (ph - 0.5) * 2;
      const ax = -3500, bx = 3500, zz = -5200 - 1800 * Math.sin(this.ferryA * 3);
      const nx = go ? ax + (bx - ax) * f : bx + (ax - bx) * f, nz = zz + Math.sin(f * Math.PI) * 600 * (go ? 1 : -1);
      if (Math.hypot(nx - fe.x, nz - fe.z) > 50) fe.trail.pts.length = 0;
      if (Math.hypot(nx - fe.x, nz - fe.z) > 0.01) fe.h = Math.atan2(nx - fe.x, -(nz - fe.z));
      fe.x = nx; fe.z = nz;
      bob(fe, 0.3, Math.sin(rt * 0.3) * 0.01);
    }
    if (fe) fe.g.visible = this.sea && !this.land(fe.x, fe.z, 1.02);
    // kitesurfeurs : bords de largue le long de la plage, sauts de temps en temps
    for (const k of this.kites) {
      if (!k.g.visible) continue;
      const tx = k.dir > 0 ? k.bx : k.ax, tz = k.dir > 0 ? k.bz : k.az;
      if (Math.hypot(tx - k.x, tz - k.z) < 20) k.dir = -k.dir;
      k.h = Math.atan2(tx - k.x, -(tz - k.z)); k.v = 8 + Math.sin(rt * 0.3 + k.L) * 2;
      k.x += Math.sin(k.h) * k.v * dt; k.z -= Math.cos(k.h) * k.v * dt;
      if (k.jump > 0) { k.jump -= dt; k.jy = Math.max(0, Math.sin((1 - k.jump / 2.2) * Math.PI) * 7); if (k.jump <= 0) { k.jy = 0; if (Math.hypot(k.x - me.x, k.z - me.y) < 900) this.splash(k.x, this.wh(k.x, k.z), k.z, 18); } }
      else if (Math.random() < dt / 12) k.jump = 2.2;
      const yw = this.wh(k.x, k.z), side = norm(k.h - wd) >= 0 ? 1 : -1;
      k.g.position.set(k.x, yw * 0.9 + 0.05 + k.jy, k.z); k.g.rotation.set(0, -k.h, side * (k.jump > 0 ? 0.2 : 0.45), 'YXZ');
      if (k.jump <= 0) k.trail.push(k.x, k.z, k.h, k.v, rt);
      // l'aile vole sous le vent, à 20 m de haut, et danse un peu
      const dx = -Math.sin(wd), dz = Math.cos(wd), kx = k.x + dx * 18 + Math.cos(wd) * side * 6, kz = k.z + dz * 18 + Math.sin(wd) * side * 6, ky = 18 + k.jy * 0.8 + Math.sin(rt * 0.9 + k.L) * 1.5;
      k.kite.position.set(kx, ky, kz); k.kite.rotation.set(0, -wd + Math.PI / 2, Math.sin(rt * 0.7) * 0.2 + side * 0.25, 'YXZ');
      const lp = (k.lines.geometry.attributes.position as T.BufferAttribute), hx = k.x, hy = k.g.position.y + 1.1, hz = k.z;
      lp.setXYZ(0, hx, hy, hz); lp.setXYZ(1, kx + Math.cos(wd) * 4.5, ky, kz + Math.sin(wd) * 4.5); lp.setXYZ(2, hx, hy, hz); lp.setXYZ(3, kx - Math.cos(wd) * 4.5, ky, kz - Math.sin(wd) * 4.5); lp.needsUpdate = true;
    }
    // baleine : souffle, dos qui roule, la queue qui se lève et elle sonde
    if (this.sea && this.venue?.decor.dolphins) {
      if (this.whaleOn < 0) {
        this.whaleT -= dt;
        if (this.whaleT <= 0) {
          this.whaleT = 80 + Math.random() * 90;
          const a = me.h + (Math.random() < 0.5 ? 1 : -1) * (0.5 + Math.random() * 0.9), r = 220 + Math.random() * 380, x = me.x + Math.sin(a) * r, z = me.y - Math.cos(a) * r;
          if (!this.land(x, z, 1.3)) { this.whaleOn = 0; this.whaleX = x; this.whaleZ = z; this.whaleH = Math.random() * TAU; this.whaleSp = 1.5; }
        }
      }
      const w = this.whale;
      w.visible = this.whaleOn >= 0;
      if (this.whaleOn >= 0) {
        const t = this.whaleOn += dt, T1 = 14;
        this.whaleX += Math.sin(this.whaleH) * this.whaleSp * dt; this.whaleZ -= Math.cos(this.whaleH) * this.whaleSp * dt;
        // trois respirations (dos + souffle), puis la plongée queue en l'air
        const ph = t % 4.6, n = Math.floor(t / 4.6), dive = n >= 2;
        let y = -6, pitch = 0; const fl = w.userData.fl as T.Group;
        if (!dive) { const f = ph / 4.6; y = -1.9 + Math.sin(f * Math.PI) * 1.4 - 1.2; pitch = -Math.cos(f * Math.PI) * 0.18; fl.rotation.x = 0; if (ph < dt * 1.5) this.splash(this.whaleX + Math.sin(this.whaleH) * -5, 1.5, this.whaleZ - Math.cos(this.whaleH) * -5, 50, 9); }
        else { const f = clamp((t - 9.2) / 4.8, 0, 1); y = -2.2 - f * 6; pitch = 0.35 + f * 0.9; fl.rotation.x = -f * 0.6; if (Math.abs(t - 12.2) < dt) this.splash(this.whaleX - Math.sin(this.whaleH) * 7, 0.5, this.whaleZ + Math.cos(this.whaleH) * 7, 40, 2); }
        w.position.set(this.whaleX, this.wh(this.whaleX, this.whaleZ) * 0.8 + y, this.whaleZ); w.rotation.set(pitch, -this.whaleH, 0, 'YXZ');
        if (t > T1) this.whaleOn = -1;
      }
    } else this.whale.visible = false;
    // fous de Bassan : ils tournent haut puis plongent ailes repliées, gerbe à l'impact
    if (this.sea) {
      this.gannetT -= dt;
      if (this.gannetT <= 0) {
        this.gannetT = 18 + Math.random() * 30;
        const a = me.h + (Math.random() - 0.5) * 2.2, r = 70 + Math.random() * 160, cx = me.x + Math.sin(a) * r, cz = me.y - Math.cos(a) * r;
        this.gannets.forEach((gn, i) => { gn.x = cx + (Math.random() - 0.5) * 40; gn.z = cz + (Math.random() - 0.5) * 40; gn.y = 28 + Math.random() * 10; gn.t = -i * 0.7 - Math.random() * 1.5; gn.vy = 0; gn.dove = false; gn.g.visible = true; });
      }
      for (const gn of this.gannets) {
        if (!gn.g.visible) continue;
        gn.t += dt; const u = gn.g.userData;
        if (gn.t < 0) { gn.x += Math.cos(rt + gn.z) * 6 * dt; gn.z += Math.sin(rt + gn.x) * 6 * dt; const f = Math.sin(rt * 7 + gn.x) * 0.5; u.wl.rotation.z = f; u.wr.rotation.z = -f; gn.g.rotation.set(0, rt * 0.5, 0.3); }
        else if (!gn.dove) {
          gn.vy -= 18 * dt; gn.y += gn.vy * dt; u.wl.rotation.z = 1.3; u.wr.rotation.z = -1.3; gn.g.rotation.set(-Math.PI / 2 + 0.15, 0, 0);
          const yw = this.wh(gn.x, gn.z); if (gn.y < yw) { gn.dove = true; gn.t = 0; if (Math.hypot(gn.x - me.x, gn.z - me.y) < 700) this.splash(gn.x, yw, gn.z, 16, 4); }
        } else if (gn.t > 2.5) gn.g.visible = false;
        else gn.y = this.wh(gn.x, gn.z) - 2;
        gn.g.position.set(gn.x, gn.y, gn.z);
      }
    }
    // bouées et casiers qui dansent ; la houle qui brise sur les cailloux
    for (const o of this.static_.children) if (o.userData.bob != null) { const ph = o.userData.bob; o.position.y = this.wh(o.position.x, o.position.z) * 0.8 - 0.3; o.rotation.set(Math.sin(rt * 1.2 + ph) * 0.08, ph, Math.cos(rt * 1.05 + ph) * 0.08); }
    if (this.floats) {
      const { m, p } = this.floats;
      p.forEach((o, i) => {
        const d = Math.abs(o.x - me.x) + Math.abs(o.z - me.y);
        this.mtx.compose(this.v3.set(o.x, d < 2500 ? this.wh(o.x, o.z) * 0.85 : 0, o.z), this.q.setFromEuler(this.e.set(Math.sin(rt * 1.7 + o.s) * 0.2, o.s, Math.cos(rt * 1.4 + o.s) * 0.2)), this.one);
        m.setMatrixAt(i, this.mtx);
      });
      m.instanceMatrix.needsUpdate = true;
    }
    for (const r of this.reefs) {
      if (Math.abs(r.x - me.x) + Math.abs(r.z - me.y) > 1100) continue;
      r.t -= dt;
      if (r.t <= 0) { r.t = 2.5 + Math.random() * 4 / Math.max(0.3, amp); this.splash(r.x + (Math.random() - 0.5) * 14, 0.5, r.z + (Math.random() - 0.5) * 14, Math.round(10 + 30 * clamp(amp, 0.2, 1.6)), 2 + amp * 3); }
    }
    void boats; void islandHeight;
  }
}
