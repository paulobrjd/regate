// Modèle 3D d'un monotype côtier de 10 m : carène fine à tableau ouvert, petit rouf, grand cockpit, quille à bulbe,
// safran suspendu, barre franche et stick, mât à deux étages de barres de flèche, gréement fractionné,
// bout-dehors rétractable pour le spi asymétrique, winchs, filières. Unités : mètres, étrave vers -z, tribord vers +x.
import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mats, liveryTex, blade, drumTex, type ImocaParts } from './imoca';
import type { Geo } from './geo';

export const L = 10;
const sm = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** t ∈ [0,1] de l'étrave au tableau. */
export const HZ = (t: number) => -L / 2 + t * L;
/** Demi-largeur au livet : étrave fine, maître-bau à 62 %, tableau large. */
export const HW = (t: number) => t < 0.62 ? 1.5 - 1.38 * Math.pow(1 - t / 0.62, 2) : 1.5 - 0.2 * Math.pow((t - 0.62) / 0.38, 1.5);
/** Hauteur du livet au-dessus de la flottaison. */
const HT = (t: number) => 0.82 - 0.22 * t + 0.04 * Math.sin(Math.PI * t);
/** Ligne de quille (fond de carène). */
const HK = (t: number) => t < 0.45 ? 0.28 - 0.62 * (1 - Math.pow(1 - t / 0.45, 2)) : -0.34 + 0.3 * Math.pow((t - 0.45) / 0.55, 1.3);
/** Bouchain doux : hauteur et demi-largeur. */
const HC = (t: number) => 0.1 + 0.3 * Math.pow(1 - t, 3);
const XC = (t: number) => HW(t) * (0.9 - 0.3 * Math.pow(1 - t, 4));
/** Pont : bouge léger, petit rouf devant le cockpit, grand cockpit ouvert sur l'arrière. */
export const deckY = (t: number, w: number) => {
  const a = Math.abs(w);
  const cabin = sm(0.6, 0.5, a) * sm(0.27, 0.31, t) * sm(0.58, 0.54, t);
  const cockpit = sm(0.8, 0.7, a) * sm(0.58, 0.62, t);
  return HT(t) + 0.05 * (1 - w * w) + 0.3 * cabin - 0.42 * cockpit;
};
export const MAST_T = 0.38, MAST_Z = HZ(MAST_T), DECK = deckY(MAST_T, 0);
export const WINCHES = [{ x: HW(0.66) * 0.86, t: 0.66, r: 0.085 }];
export const TRAV_T = 0.745, TILLER_L = 1.25, EXT_L = 1.0;
/** Bout-dehors : longueur sortie (m). */
export const SPRIT = 1.9;

export const COTIER_GEO: Geo = {
  L, HZ, HW, deckY, MAST_Z, DECK, WINCHES, TRAV_T, EXT_L,
  mastTop: 14.2, headFwd: 0.15, mainFoot: 4.0, mainTop: 1.5, reefH: [12.8, 10.3], wingMast: false, sheetOnBoom: 3.5,
  sails: {
    F1: { tz: 0.15, head: 11.2, foot: 3.4, clewH: 0.3, out: 1, camber: 0.11, draft: 0.38, twist: 0.2, sag: 0.07, luffFwd: 0, leech: -0.01, footRound: 0.2, leechPow: 1 },
    F2: { tz: 0.3, head: 10.4, foot: 3.0, clewH: 0.4, out: 1, camber: 0.1, draft: 0.38, twist: 0.2, sag: 0.06, luffFwd: 0, leech: -0.01, footRound: 0.15, leechPow: 1 },
    SPI: { tz: -SPRIT, head: 13.6, foot: 6.2, clewH: 1.0, out: 1.15, camber: 0.2, draft: 0.46, twist: 0.38, sag: 0.9, luffFwd: 1.0, leech: 0.12, footRound: 0.6, leechPow: 0.75 },
  },
  big: ['SPI'], lead: { t: 0.44, k: 0.62 }, leadBig: { t: 0.95, k: 0.92 },
};

/** Point de la demi-section : s ∈ [0,1] de la quille au livet. */
function sect(t: number, s: number): [number, number] {
  const k = 0.55;
  if (s <= k) { const u = s / k; return [XC(t) * Math.pow(u, 0.75), HK(t) + (HC(t) - HK(t)) * Math.pow(u, 2.2)]; }
  const v = (s - k) / (1 - k);
  return [XC(t) + (HW(t) - XC(t)) * Math.pow(v, 1.3), HC(t) + (HT(t) - HC(t)) * v];
}

export interface CotierParts extends ImocaParts { sprit: T.Group }

let m2: { wire: T.Material; life: T.Material; line: (c: string) => T.Material } | null = null;
const lineMats = new Map<string, T.Material>();
function mats2() {
  return m2 ?? (m2 = {
    wire: new T.MeshStandardMaterial({ color: '#b9c0c6', roughness: 0.3, metalness: 0.9 }),
    life: new T.MeshStandardMaterial({ color: '#eceeea', roughness: 0.6 }),
    line: (c: string) => { let m = lineMats.get(c); if (!m) { m = new T.MeshStandardMaterial({ color: c, roughness: 0.8 }); lineMats.set(c, m); } return m; },
  });
}
/** Câbles : un cylindre fin par segment, fusionnés en une seule géométrie. */
function cables(segs: number[][][], r: number, mat: T.Material): T.Mesh {
  const list: T.BufferGeometry[] = [], up = new T.Vector3(0, 1, 0), q = new T.Quaternion();
  for (const [a, b] of segs) {
    const A = new T.Vector3(a[0], a[1], a[2]), B = new T.Vector3(b[0], b[1], b[2]), d = B.clone().sub(A), len = d.length();
    const g = new T.CylinderGeometry(r, r, len, 5, 1, true); g.deleteAttribute('uv'); g.translate(0, len / 2, 0);
    g.applyQuaternion(q.setFromUnitVectors(up, d.normalize())); g.translate(A.x, A.y, A.z); list.push(g);
  }
  const m = new T.Mesh(mergeGeometries(list, false)!, mat); m.castShadow = true; return m;
}

export function buildCotier(roll: T.Group, col: string, name: string, num: string): CotierParts {
  const M = mats();
  // --- carène ---
  const N = 80, S = 22, pos: number[] = [], uv: number[] = [], colr: number[] = [], idx: number[] = [];
  const tOf = (i: number) => Math.pow(i / N, 1.1);
  for (let i = 0; i <= N; i++) {
    const t = tOf(i);
    for (let j = -S; j <= S; j++) {
      const s = Math.abs(j) / S, [x, y] = sect(t, s);
      pos.push(Math.sign(j) * x, y, HZ(t)); uv.push(t, (j + S) / (2 * S));
      const k = y < -0.01 ? 0.2 : y < 0.05 ? 0.05 : 1; // antifouling, liseré de flottaison
      colr.push(k, k, k);
    }
  }
  const W2 = 2 * S + 1;
  for (let i = 0; i < N; i++) for (let j = 0; j < 2 * S; j++) { const a = i * W2 + j, b = a + 1, c = a + W2, d = c + 1; idx.push(a, b, c, b, d, c); }
  const cap = (i: number, flip: boolean) => {
    const t = tOf(i), ci = pos.length / 3; pos.push(0, (HT(t) + HK(t)) / 2 + 0.1, HZ(t)); uv.push(t, 0.5); colr.push(1, 1, 1);
    for (let j = 0; j < 2 * S; j++) { const a = i * W2 + j; if (flip) idx.push(ci, a + 1, a); else idx.push(ci, a, a + 1); }
  };
  cap(0, true); cap(N, false);
  const hg = new T.BufferGeometry();
  hg.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); hg.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  hg.setAttribute('color', new T.Float32BufferAttribute(colr, 3)); hg.setIndex(idx); hg.computeVertexNormals();
  const hull = new T.Mesh(hg, new T.MeshStandardMaterial({ map: liveryTex(col, name, num), vertexColors: true, roughness: 0.22, metalness: 0.05, side: T.DoubleSide }));
  hull.castShadow = true; hull.receiveShadow = true; roll.add(hull);

  // --- pont : rouf et cockpit modelés dans la surface ---
  {
    const K = 28, p: number[] = [], u: number[] = [], id: number[] = [];
    for (let i = 0; i <= N; i++) { const t = tOf(i); for (let k = 0; k <= K; k++) { const w = -1 + 2 * k / K; p.push(w * HW(t) * 0.995, deckY(t, w), HZ(t)); u.push(t * 2, (w + 1) * 0.6); } }
    for (let i = 0; i < N; i++) for (let k = 0; k < K; k++) { const a = i * (K + 1) + k, b = a + 1, c = a + K + 1, d = c + 1; id.push(a, c, b, b, c, d); }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(u, 2)); g.setIndex(id); g.computeVertexNormals();
    const deck = new T.Mesh(g, M.deck); deck.receiveShadow = true; deck.castShadow = true; roll.add(deck);
  }
  // hublots du rouf, panneau de descente, capot de spi à l'avant
  for (const sx of [-1, 1]) { const w = new T.Mesh(new T.BoxGeometry(0.03, 0.09, 0.9), M.glass); w.position.set(sx * HW(0.43) * 0.55, deckY(0.43, 0.55) - 0.12, HZ(0.43)); w.rotation.z = sx * 0.5; roll.add(w); }
  { const comp = new T.Mesh(new T.BoxGeometry(0.55, 0.32, 0.06), new T.MeshStandardMaterial({ color: '#0b1014', roughness: 1 })); comp.position.set(0, deckY(0.6, 0) + 0.2, HZ(0.585)); roll.add(comp);
    const sh = new T.Mesh(new T.BoxGeometry(0.62, 0.05, 0.7), M.glass); sh.position.set(0, deckY(0.5, 0) + 0.03, HZ(0.5)); roll.add(sh);
    const hatch = new T.Mesh(new T.BoxGeometry(0.5, 0.04, 0.5), M.glass); hatch.position.set(0, deckY(0.2, 0) + 0.02, HZ(0.2)); roll.add(hatch); }

  // --- winchs primaires sur les hiloires ---
  const winches: { g: T.Group; i: number; sx: number }[] = [];
  const drumM = new T.MeshStandardMaterial({ map: drumTex(), roughness: 0.3, metalness: 0.85 });
  WINCHES.forEach((wp, i) => { for (const sx of [-1, 1]) {
    const x = sx * wp.x, t = wp.t, y = deckY(t, x / HW(t));
    const g = new T.Group(); g.position.set(x, y, HZ(t)); roll.add(g);
    const w = new T.Mesh(new T.CylinderGeometry(wp.r, wp.r * 1.25, 0.2, 18), drumM); w.position.y = 0.11; w.castShadow = true; g.add(w);
    const top = new T.Mesh(new T.CylinderGeometry(wp.r * 0.7, wp.r * 0.9, 0.06, 12), M.dark); top.position.y = 0.24; g.add(top);
    winches.push({ g, i, sx });
  } });
  const handles = [-1, 1].map(sx => {
    const wp = WINCHES[0], g = new T.Group(); g.position.set(sx * wp.x, deckY(wp.t, wp.x / HW(wp.t)) + 0.28, HZ(wp.t));
    const arm = new T.Mesh(new T.BoxGeometry(0.2, 0.02, 0.03), M.metal); arm.position.x = 0.1; g.add(arm);
    const grip = new T.Mesh(new T.CylinderGeometry(0.02, 0.02, 0.1, 8), M.dark); grip.position.set(0.2, 0.06, 0); g.add(grip);
    g.visible = false; roll.add(g); return g;
  });

  // --- rail et chariot de grand-écoute en travers du cockpit, sangles de rappel ---
  const floor = (t: number) => deckY(t, 0);
  { const t = TRAV_T, track = new T.Mesh(new T.BoxGeometry(HW(t) * 1.35, 0.04, 0.08), M.metal); track.position.set(0, floor(t) + 0.03, HZ(t)); roll.add(track); }
  const car = new T.Mesh(new T.BoxGeometry(0.16, 0.08, 0.12), M.dark); car.position.set(0, floor(TRAV_T) + 0.08, HZ(TRAV_T)); roll.add(car);
  { const strapM = new T.MeshStandardMaterial({ color: '#1d2a36', roughness: 0.9 });
    for (const sx of [-0.35, 0.35]) { const st = new T.Mesh(new T.BoxGeometry(0.05, 0.02, 2.4), strapM); st.position.set(sx, floor(0.82) + 0.12, HZ(0.82)); roll.add(st); } }

  // --- safran suspendu, barre franche et stick ---
  const rud = new T.Group(); rud.position.set(0, HK(0.95) + 0.05, HZ(0.95)); roll.add(rud);
  { const bl = blade(0.32, 0.12, 1.45, M.carbon); bl.castShadow = true; rud.add(bl);
    const stock = new T.Mesh(new T.CylinderGeometry(0.03, 0.03, floor(0.95) - HK(0.95), 8), M.metal); stock.position.y = (floor(0.95) - HK(0.95)) / 2; rud.add(stock); }
  const tiller = new T.Group(); tiller.position.set(0, floor(0.95) + 0.22, HZ(0.95)); roll.add(tiller);
  { const wood = new T.MeshStandardMaterial({ color: '#a8743f', roughness: 0.35, metalness: 0.05 });
    const g = new T.CylinderGeometry(0.022, 0.035, TILLER_L, 10); g.rotateX(Math.PI / 2); g.translate(0, 0, -TILLER_L / 2);
    const bar = new T.Mesh(g, wood); bar.rotation.x = 0.12; bar.castShadow = true; tiller.add(bar);
    const head = new T.Mesh(new T.BoxGeometry(0.1, 0.12, 0.2), M.metal); tiller.add(head);
    const post = new T.Mesh(new T.CylinderGeometry(0.035, 0.035, 0.22, 8), M.metal); post.position.y = -0.11; tiller.add(post); }
  const tillerExt = new T.Group(); tillerExt.position.set(0, TILLER_L * Math.sin(0.12), -TILLER_L * Math.cos(0.12)); tiller.add(tillerExt);
  { const g = new T.CylinderGeometry(0.014, 0.014, EXT_L, 8); g.translate(0, EXT_L / 2, 0);
    tillerExt.add(new T.Mesh(g, M.carbon));
    const grip = new T.Mesh(new T.CylinderGeometry(0.022, 0.022, 0.14, 10), M.dark); grip.position.y = EXT_L - 0.05; tillerExt.add(grip); }

  // --- quille : voile profilé et bulbe ---
  const keelG = new T.Group(); keelG.position.set(0, HK(0.47) + 0.05, HZ(0.47)); roll.add(keelG);
  { const fin = blade(0.72, 0.11, 1.75, M.dark); fin.castShadow = true; keelG.add(fin);
    const prof: T.Vector2[] = [];
    for (let i = 0; i <= 20; i++) { const z = i / 20; prof.push(new T.Vector2(0.2 * Math.pow(Math.sin(Math.PI * Math.pow(z, 0.8)), 0.7) + 0.001, (z - 0.4) * 1.7)); }
    const bg = new T.LatheGeometry(prof, 16); bg.rotateX(Math.PI / 2);
    const bulb = new T.Mesh(bg, M.dark); bulb.position.set(0, -1.82, 0.1); keelG.add(bulb); }

  // --- mât, barres de flèche, bôme, hale-bas ---
  const H = COTIER_GEO.mastTop;
  const mg = new T.CylinderGeometry(0.055, 0.08, H, 14); mg.scale(1, 1, 1.45);
  const mast = new T.Mesh(mg, M.carbon); mast.position.set(0, DECK + H / 2, MAST_Z); mast.castShadow = true; roll.add(mast);
  for (const [hgt, len] of [[5.2, 0.95], [9.4, 0.7]]) for (const sx of [-1, 1]) {
    const sp = new T.Mesh(new T.BoxGeometry(len, 0.035, 0.07), M.carbon); sp.position.set(sx * len / 2, hgt - H / 2, 0.15); sp.rotation.y = sx * 0.35; mast.add(sp);
  }
  const boomG = new T.Group(); boomG.position.set(0, DECK + 0.95, MAST_Z + 0.15); roll.add(boomG);
  { const bg = new T.CylinderGeometry(0.05, 0.065, 4.3, 10); bg.rotateX(Math.PI / 2); bg.translate(0, 0, 2.15); bg.scale(1, 1.5, 1);
    const boom = new T.Mesh(bg, M.carbon); boom.castShadow = true; boomG.add(boom);
    // hale-bas : du pied de mât vers la bôme
    const vg = new T.CylinderGeometry(0.012, 0.012, 1.25, 6); vg.translate(0, 0.62, 0); const vang = new T.Mesh(vg, M.dark);
    vang.position.set(0, -0.8, -0.05); vang.rotation.x = 0.92; boomG.add(vang);
    const blk = new T.Mesh(new T.TorusGeometry(0.04, 0.012, 6, 10), M.metal); blk.position.set(0, -0.08, COTIER_GEO.sheetOnBoom); boomG.add(blk); }

  // --- bout-dehors rétractable (sort quand on envoie le spi) ---
  const sprit = new T.Group(); sprit.position.set(0, deckY(0.02, 0) + 0.08, HZ(0.02) + 1.0); roll.add(sprit);
  { const g = new T.CylinderGeometry(0.035, 0.045, 2.6, 10); g.rotateX(Math.PI / 2); g.translate(0, 0, 0.3);
    sprit.add(new T.Mesh(g, M.carbon));
    const tip = new T.Mesh(new T.TorusGeometry(0.04, 0.012, 6, 10), M.metal); tip.position.z = -1.0; sprit.add(tip); }

  // --- gréement dormant (fractionné, sans pataras) en câbles inox, filières gainées, chandeliers ---
  {
    const wire: number[][][] = [], life: number[][][] = [], posts: number[][][] = [];
    const top = [0, DECK + H - 0.1, MAST_Z];
    for (const sx of [-1, 1]) {
      const s1 = [sx * 0.95, DECK + 5.2, MAST_Z + 0.3], s2 = [sx * 0.7, DECK + 9.4, MAST_Z + 0.28], cp = [sx * HW(0.42) * 0.95, HT(0.42) + 0.06, HZ(0.42) + 0.3];
      wire.push([top, s2], [s2, s1], [s1, cp], [[0, DECK + 9.4, MAST_Z], s1], [[0, DECK + 5.2, MAST_Z], cp]);
      let prev: number[] | null = null, prevLow: number[] | null = null;
      for (let t = 0.1; t <= 0.86; t += 0.095) {
        const x = sx * HW(t) * 0.96, y0 = deckY(t, 0.96) + 0.02, p0 = [x, y0, HZ(t)], p1 = [x * 1.02, y0 + 0.55, HZ(t)], pm = [x * 1.01, y0 + 0.3, HZ(t)];
        posts.push([p0, p1]); if (prev) life.push([prev, p1]); if (prevLow) life.push([prevLow, pm]); prev = p1; prevLow = pm;
      }
      if (prev) life.push([prev, [sx * HW(0.99) * 0.9, HT(0.99) + 0.05, HZ(0.99)]]);
      // cadènes et embases de chandeliers
      const cpl = new T.Mesh(new T.BoxGeometry(0.03, 0.08, 0.06), M.metal); cpl.position.set(cp[0], cp[1] + 0.02, cp[2]); roll.add(cpl);
      // embouts de barres de flèche
      for (const sp of [s1, s2]) { const tip = new T.Mesh(new T.SphereGeometry(0.03, 8, 6), M.dark); tip.position.set(sp[0], sp[1], sp[2]); roll.add(tip); }
    }
    roll.add(cables(wire, 0.0045, mats2().wire), cables(life, 0.006, mats2().life), cables(posts, 0.012, M.metal));
  }
  // --- rail de fargue, ferrure d'étrave, tête de mât (girouette), vit-de-mulet, embout de bôme ---
  for (const sx of [-1, 1]) {
    const pts: T.Vector3[] = [];
    for (let k = 0; k <= 30; k++) { const t = 0.02 + k / 30 * 0.96; pts.push(new T.Vector3(sx * HW(t) * 0.985, deckY(t, 0.985) + 0.018, HZ(t))); }
    const rail = new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(pts), 60, 0.016, 5), M.dark); rail.castShadow = true; roll.add(rail);
  }
  { const stem = new T.Mesh(new T.BoxGeometry(0.07, 0.08, 0.22), M.metal); stem.position.set(0, deckY(0.01, 0) + 0.06, HZ(0.012)); roll.add(stem);
    const crane = new T.Mesh(new T.BoxGeometry(0.05, 0.04, 0.35), M.carbon); crane.position.set(0, DECK + H + 0.02, MAST_Z + 0.12); roll.add(crane);
    const vane = new T.Group(); vane.position.set(0, DECK + H + 0.12, MAST_Z + 0.2); roll.add(vane);
    const arm = new T.Mesh(new T.BoxGeometry(0.008, 0.008, 0.38), M.dark); vane.add(arm);
    const fin = new T.Mesh(new T.PlaneGeometry(0.08, 0.06), new T.MeshBasicMaterial({ color: '#ff3b30', side: T.DoubleSide })); fin.rotation.y = Math.PI / 2; fin.position.z = 0.17; vane.add(fin);
    const step = new T.Mesh(new T.CylinderGeometry(0.11, 0.13, 0.06, 12), M.metal); step.position.set(0, DECK + 0.03, MAST_Z); roll.add(step); }
  // --- drisses et bosses : du pied de mât aux bloqueurs du rouf, queues lovées à l'entrée du cockpit ---
  {
    const cols = ['#e53935', '#1e88e5', '#fdd835', '#43a047'];
    for (const sx of [-1, 1]) cols.forEach((c, i) => {
      const cm = mats2().line(c), x0 = sx * (0.16 + i * 0.07), t = 0.55, y = deckY(t, Math.abs(x0) / HW(t)) + 0.04;
      const clutch = new T.Mesh(new T.BoxGeometry(0.05, 0.05, 0.12), M.dark); clutch.position.set(x0, y, HZ(t)); roll.add(clutch);
      const pts = [new T.Vector3(sx * 0.07, DECK + 0.12 + i * 0.03, MAST_Z + 0.08), new T.Vector3(x0 * 0.8, DECK + 0.02, HZ(0.46)), new T.Vector3(x0, y + 0.01, HZ(t) - 0.08), new T.Vector3(x0, y - 0.02, HZ(t) + 0.12), new T.Vector3(x0 * 1.2, deckY(0.6, 0.3) + 0.02, HZ(0.62))];
      roll.add(new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(pts), 24, 0.006, 4), cm));
      const coil = new T.Mesh(new T.TorusGeometry(0.06 + i * 0.008, 0.009, 4, 14), cm); coil.rotation.x = Math.PI / 2; coil.position.set(x0 * 1.2, deckY(0.62, 0.3) + 0.012 + i * 0.008, HZ(0.62)); roll.add(coil);
    });
  }
  {
    const pulpit = new T.TubeGeometry(new T.CatmullRomCurve3([
      new T.Vector3(-HW(0.1) * 0.95, HT(0.1) + 0.04, HZ(0.1)), new T.Vector3(-HW(0.1) * 0.95, HT(0.1) + 0.55, HZ(0.1)),
      new T.Vector3(0, deckY(0.01, 0) + 0.55, HZ(0.01) + 0.15), new T.Vector3(HW(0.1) * 0.95, HT(0.1) + 0.55, HZ(0.1)), new T.Vector3(HW(0.1) * 0.95, HT(0.1) + 0.04, HZ(0.1)),
    ]), 30, 0.015, 6);
    roll.add(new T.Mesh(pulpit, M.metal));
  }
  // rails de foc sur le roof, poulies de renvoi des écoutes de spi à l'arrière
  for (const sx of [-1, 1]) {
    const lt = COTIER_GEO.lead, x = sx * HW(lt.t) * lt.k;
    const tr = new T.Mesh(new T.BoxGeometry(0.04, 0.025, 0.8), M.metal); tr.position.set(x, deckY(lt.t, lt.k) + 0.015, HZ(lt.t)); roll.add(tr);
    const blk = new T.Mesh(new T.TorusGeometry(0.035, 0.012, 6, 10), M.metal); blk.position.set(x, deckY(lt.t, lt.k) + 0.08, HZ(lt.t)); roll.add(blk);
    const lb = COTIER_GEO.leadBig, sb = new T.Mesh(new T.TorusGeometry(0.035, 0.012, 6, 10), M.metal); sb.position.set(sx * HW(lb.t) * lb.k, deckY(lb.t, lb.k) + 0.07, HZ(lb.t)); roll.add(sb);
  }
  // groupes vides : ce bateau n'a ni foils ni colonne de moulin à café
  const foilP = new T.Group(), foilS = new T.Group(), pedCrank = new T.Group();
  return { roll, mast, boomG, keelG, foilP, foilS, ruds: [rud], car, tiller, tillerExt, winches, handles, pedCrank, sprit };
}
