// Équipage de quatre sur le monotype côtier, chacun à son poste :
//  0 barreur : assis au vent à l'arrière, stick en main, il se penche dehors quand ça gîte ;
//  1 régleur de grand-voile : devant le barreur, l'écoute en main, il borde et choque (pompe dans les risées) ;
//  2 régleur de foc / spi : au rappel jambes dehors au près ; au virement il reste sous le vent pour mouliner
//    sur le nouveau winch, puis repasse au vent ; sous spi, il joue l'écoute en permanence en regardant la voile ;
//  3 équipier d'avant : au rappel devant ; envoie le spi en tirant la drisse au pied de mât, l'affale dans le capot,
//    change le foc sur la plage avant ; par petit temps il se met sous le vent pour faire gîter le bateau.
// Tous traversent le cockpit accroupis sous la bôme aux virements et aux empannages.
// Chaque manœuvre a son ballet :
//  - pré-départ : l'équipier d'avant est debout à l'étrave, une main sur l'étai, et annonce la distance à la ligne
//    avec le bras (bras tendu, puis moulinets dans les dix dernières secondes) ;
//  - virement : le régleur largue l'ancienne écoute, l'équipier d'avant reprend la nouvelle à la main, à grandes
//    brassées, derrière le winch ; le régleur mouline puis l'équipier d'avant file au rappel ; le régleur de GV
//    reborde à grands coups de bras en arrivant au vent ;
//  - empannage sous spi : le régleur de GV fait passer la bôme, le régleur de spi reprend la nouvelle écoute à la
//    main, l'équipier d'avant aide le spi à passer devant l'étai depuis le pied de mât ;
//  - passage de bouée : on borde (ou on choque) à grands gestes ;
//  - au rappel, l'équipier d'avant annonce les risées en tendant le bras au vent ; le barreur lève les yeux sur ses penons ;
//  - à l'arrivée, tout le monde lève les bras.
import * as T from 'three';
import { Skipper, type Pose } from './skipper';
import { HZ, HW, deckY, MAST_Z, DECK, WINCHES, SPRIT, EXT_L } from './cotier';

/** Pièces du bateau que l'équipage manipule. */
export interface CrewParts { sprit: T.Group | null; tillerExt: T.Group; handles: T.Group[]; winches: { g: T.Group; sx: number }[]; car: T.Object3D }
import type { Boat } from '../physics/boat';
import { D, clamp, norm } from '../util/math';

type Kind = 'in' | 'out' | 'stand' | 'grind' | 'tail' | 'mast' | 'hatch' | 'bow' | 'brace' | 'pull' | 'call' | 'spot' | 'cheer';
/** Bout qu'on reprend à la main ('pull') : écoute de voile d'avant ou de spi, ou grand-écoute. */
type Rope = 'sheet' | 'main';
interface Post { side: number; t: number; kind: Kind; k?: number; rope?: Rope; src?: number[] }
interface Man { sk: Skipper; x: number; t: number; yaw: number; walk: number; ready: number }

const P0: Post = { side: 0, t: 0.8, kind: 'stand' };

export class Crew {
  readonly men: Man[];
  /** Bout-dehors sorti 0..1. */
  spi = 0;
  /** Mains qui tiennent les écoutes (coordonnées du pont) ; côté du winch où passe l'écoute de voile d'avant. */
  readonly mainTail = new T.Vector3(); readonly sheetTail = new T.Vector3(); sheetWinch = 1; sheetHeld = false;
  private tack = 0; private manT = 99; private gybe = false; private leg = -1; private legT = 99; private finT = -1;
  /** Temps de course (s) : négatif avant le départ. */
  rt = 0;
  private lastMain = -1; private lastHead = -1; private mainT = 0; private headT = 0;
  private crank = 0;
  private v = new T.Vector3(); private v2 = new T.Vector3(); private v3 = new T.Vector3(); private q = new T.Quaternion();
  private readonly up = new T.Vector3(0, 1, 0);

  constructor(private roll: T.Group, col: string) {
    this.mainTail.set(0, deckY(0.78, 0) + 0.4, HZ(0.78));
    this.men = [0, 1, 2, 3].map(i => {
      const sk = new Skipper(col, i); roll.add(sk.root);
      return { sk, x: -HW(0.8) * 0.9, t: [0.87, 0.77, 0.64, 0.5][i], yaw: 0, walk: i, ready: 0 };
    });
  }

  set visible(v: boolean) { for (const m of this.men) m.sk.root.visible = v; }
  get visible(): boolean { return this.men[0].sk.root.visible; }

  /** Postes de chacun selon l'allure, le vent, la manœuvre en cours. */
  private posts(b: Boat, s: number, hk: number): Post[] {
    const head = b.cls.heads[b.head], spiUp = head.id === 'SPI' && b.headPow > 0.3;
    const down = Math.abs(b.twa) > 100 * D, light = b.tws < 7.5, breeze = b.tws >= 13;
    const lee = -s;
    const P: Post[] = [
      { side: s, t: 0.87, kind: 'in' },
      { side: s, t: 0.77, kind: 'in' },
      { side: s, t: 0.64, kind: 'out' },
      { side: s, t: 0.5, kind: 'out' },
    ];
    if (down) {
      // portant : on recule le poids ; le régleur de spi se met là où il voit la voile
      P[2] = breeze ? { side: s, t: 0.71, kind: 'in' } : { side: lee, t: 0.66, kind: 'out' };
      P[3] = breeze ? { side: s, t: 0.62, kind: 'out' } : { side: lee, t: 0.47, kind: 'out' };
      if (!spiUp) P[2] = { side: s, t: 0.68, kind: 'in' };
    } else if (light && hk < 0.3) {
      // petit temps : on fait gîter le bateau, le régleur surveille son foc sous le vent
      P[2] = { side: lee, t: 0.62, kind: 'out' };
      P[3] = { side: lee, t: 0.45, kind: 'out' };
    }
    const W = WINCHES[0], wTop = (sx: number) => [sx * W.x, deckY(W.t, W.x / HW(W.t) * sx) + 0.28, HZ(W.t)];
    if (!this.gybe && this.manT < 3.6) {
      // virement : le régleur reste sur l'ancien bord (nouveau sous-le-vent) pour mouliner le nouveau winch ;
      // l'équipier d'avant, juste derrière lui, reprend d'abord le mou à grandes brassées
      P[2] = { side: lee, t: 0.7, kind: this.manT < 0.5 ? 'tail' : this.manT < 2.6 ? 'grind' : 'tail' };
      if (this.manT > 0.15 && this.manT < 1.7) P[3] = { side: lee, t: 0.79, kind: 'pull', rope: 'sheet', src: wTop(lee), k: 0.6 };
      // le régleur de GV, arrivé au vent, reborde
      if (this.manT > 1.2 && this.manT < 3.2) P[1] = { side: s, t: 0.77, kind: 'pull', rope: 'main', k: 0.55 };
    }
    if (this.gybe && this.manT < 3) {
      // empannage : le régleur de GV fait passer la bôme à la main, debout au milieu du cockpit
      if (this.manT < 1.4) P[1] = { side: 0, t: 0.74, kind: 'stand' };
      if (spiUp) {
        // le régleur de spi reprend la nouvelle écoute, l'équipier d'avant aide le spi à passer devant
        P[2] = { side: lee, t: 0.74, kind: 'pull', rope: 'sheet', src: [lee * HW(0.95) * 0.92, deckY(0.95, 0.92) + 0.1, HZ(0.95)], k: 0.55 };
        if (this.manT < 2.4) P[3] = { side: 0, t: 0.43, kind: 'spot', k: 0.3 };
      } else P[2] = { side: lee, t: 0.7, kind: 'tail' };
    }
    // passage de bouée : on borde ou on choque à grands gestes
    if (this.legT < 3.5 && this.manT > 3) P[1] = { side: s, t: 0.77, kind: 'pull', rope: 'main', k: 0.55 };
    // manœuvres de voiles
    const T0 = b.task;
    if (T0 && T0.kind === 'head') {
      const to = b.cls.heads[T0.to].id, from = b.cls.heads[T0.from].id, p = T0.t / T0.dur;
      if (to === 'SPI') {
        // envoi : drisse au pied de mât, le régleur reprend l'écoute de spi à la main pour le faire porter
        P[3] = p < 0.85 ? { side: s, t: 0.405, kind: 'mast', k: 0.25 } : P[3];
        P[2] = p < 0.45 ? { side: lee, t: 0.7, kind: 'tail' } : { side: lee, t: 0.74, kind: 'pull', rope: 'sheet', src: [lee * HW(0.95) * 0.92, deckY(0.95, 0.92) + 0.1, HZ(0.95)], k: 0.55 };
      } else if (from === 'SPI') { P[3] = { side: 0, t: 0.24, kind: 'hatch' }; P[2] = { side: lee, t: 0.7, kind: 'tail' }; }
      else { P[3] = { side: 0, t: 0.08, kind: 'bow' }; P[2] = { side: lee, t: 0.7, kind: 'tail' }; }
    } else if (T0 && T0.kind === 'reef') {
      P[3] = { side: s, t: 0.405, kind: 'mast', k: 0.25 }; P[1] = { side: 0, t: 0.66, kind: 'stand' };
    }
    // pré-départ : l'équipier d'avant à l'étrave annonce la ligne
    if (this.rt < 0 && this.rt > -75 && !T0) P[3] = { side: 0, t: 0.07, kind: 'call' };
    // arrivée : tout le monde lève les bras
    if (this.finT >= 0 && this.finT < 5) for (let i = 1; i < 4; i++) P[i] = { side: P[i].side, t: P[i].t, kind: 'cheer' };
    if (b.knock > 0) for (let i = 0; i < 4; i++) P[i] = { side: P[i].side || s, t: P[i].t, kind: 'brace' };
    return P;
  }

  /** Origine du bout repris à la main (coordonnées du pont) : poulie, winch, ou chariot de grand-écoute. */
  private pullSrc(P: Post, parts: CrewParts, out: T.Vector3): T.Vector3 {
    if (P.rope === 'main') return out.copy(parts.car.position).add(this.up.clone().multiplyScalar(0.12));
    const s = P.src ?? [0, 0, 0]; return out.set(s[0], s[1], s[2]);
  }

  update(b: Boat, parts: CrewParts, heel: number, pitch: number, dt: number, tm: number): void {
    const tack = b.twa >= 0 ? 1 : -1, s = -tack; // s : côté au vent (x)
    if (!this.tack) this.tack = tack;
    if (tack !== this.tack) { this.tack = tack; this.manT = 0; this.gybe = Math.abs(b.twa) > 90 * D; }
    this.manT += dt;
    if (b.leg !== this.leg) { if (this.leg >= 0 && b.leg > this.leg) this.legT = 0; this.leg = b.leg; }
    this.legT += dt;
    if (b.fin != null) this.finT = this.finT < 0 ? 0 : this.finT + dt; else this.finT = -1;
    // réglages francs (l'assistance fait de petites retouches en permanence)
    if (this.lastMain >= 0) {
      const vm = Math.abs(b.mainSheet - this.lastMain) / Math.max(dt, 1e-3), vh = Math.abs(b.headSheet - this.lastHead) / Math.max(dt, 1e-3);
      this.mainT = vm > 0.05 ? 1 : Math.max(0, this.mainT - dt); this.headT = vh > 0.06 ? 1 : Math.max(0, this.headT - dt);
    }
    this.lastMain = b.mainSheet; this.lastHead = b.headSheet;
    // bout-dehors : sorti pour envoyer le spi, rentré après l'affalage
    const head = b.cls.heads[b.head], T0 = b.task;
    const hoist = T0?.kind === 'head' && b.cls.heads[T0.to].id === 'SPI', drop = T0?.kind === 'head' && b.cls.heads[T0.from].id === 'SPI';
    const spT = hoist ? 1 : drop ? (T0!.t / T0!.dur < 0.75 ? 1 : 0) : head.id === 'SPI' ? 1 : 0;
    this.spi += clamp(spT - this.spi, -dt * 0.9, dt * 0.9);
    if (parts.sprit) parts.sprit.position.z = HZ(0.02) + 1.0 - SPRIT * this.spi;

    const hd = heel / D, hk = clamp((hd - 4) / 14, 0, 1);
    const posts = this.posts(b, s, hk);
    this.roll.updateMatrixWorld(true);
    const W = (x: number, y: number, z: number, o: T.Vector3) => this.roll.localToWorld(o.set(x, y, z));
    for (const h of parts.handles) h.visible = false;
    this.sheetHeld = false;
    const spiUp = head.id === 'SPI' && b.headPow > 0.3;
    this.sheetWinch = spiUp ? 0 : -s;

    this.men.forEach((m, i) => {
      const P = posts[i] ?? P0;
      // où il doit être
      const sitK = P.kind === 'out' ? 0.97 : 0.93;
      const tx = P.kind === 'cheer' ? m.x
        : P.kind === 'in' || P.kind === 'out' || P.kind === 'brace' ? P.side * HW(P.t) * sitK
          : P.kind === 'grind' || P.kind === 'tail' ? P.side * (WINCHES[0].x - 0.42)
            : P.kind === 'pull' ? P.side * HW(P.t) * (P.k ?? 0.6)
              : P.side * (P.k ?? 0);
      const pt = P.kind === 'cheer' ? m.t : P.t;
      const dx = tx - m.x, dz = (pt - m.t) * 10, d = Math.hypot(dx, dz), walking = d > 0.06;
      if (walking) { const f = Math.min(1, 1.7 * dt / d); m.x += dx * f; m.t += (pt - m.t) * f; m.walk += dt * 9; m.ready = 0; } else m.ready += dt;
      const w = clamp(m.x / HW(m.t), -1, 1), y = deckY(m.t, w), z = HZ(m.t);
      const sitting = !walking && (P.kind === 'in' || P.kind === 'out');
      // orientation
      let yawT: number;
      if (walking) yawT = Math.atan2(-dx, -dz);
      else if (P.kind === 'out') yawT = -P.side * Math.PI / 2;
      else if (P.kind === 'in') yawT = P.side * (i === 0 ? 0.95 : 1.3);
      else if (P.kind === 'grind' || P.kind === 'tail') yawT = -P.side * 0.9;
      else if (P.kind === 'mast' || P.kind === 'hatch' || P.kind === 'bow' || P.kind === 'stand' || P.kind === 'call' || P.kind === 'spot') yawT = 0;
      else if (P.kind === 'pull') {
        // face au bout qu'il reprend
        const sp = this.pullSrc(P, parts, this.v3);
        yawT = Math.atan2(-(sp.x - m.x), -(sp.z - HZ(m.t)));
      }
      else yawT = m.yaw;
      m.yaw += norm(yawT - m.yaw) * Math.min(1, dt * 6);
      const S = m.sk;
      S.root.position.set(m.x, y, z);
      const comp = sitting ? 0.15 : 0.75; // debout, il compense la gîte ; assis, il suit le bateau
      S.root.rotation.set(-pitch * 0.6 * (sitting ? 0.3 : 1), m.yaw, tack * heel * comp, 'YXZ');

      // posture et mains
      const pose: Pose = { handL: null, handR: null, lean: 0, bend: 0.1, crouch: 0.25, walk: walking ? m.walk : null, look: 0, t: tm + i * 1.7 };
      const ducking = walking && Math.abs(m.x) < 0.95 && m.t > 0.42 && m.t < 0.85;
      if (walking) { pose.crouch = ducking ? 0.75 : 0.25; pose.bend = ducking ? 0.5 : 0.15; }
      else if (P.kind === 'in') {
        pose.sit = 1; pose.sitKnee = Math.PI / 2 - 0.5 * hk; pose.bend = -0.1 - 0.8 * hk; pose.crouch = 0;
        pose.look = (i === 0 ? 0.25 : 0.1) * -P.side + Math.sin(tm * 0.3 + i) * 0.35;
        // le barreur lève régulièrement les yeux vers les penons du foc
        if (i === 0) { const k = Math.sin(tm * 0.23 + 1); pose.nod = -0.5 * clamp((k - 0.5) / 0.3, 0, 1); }
      } else if (P.kind === 'out') {
        pose.sit = 1; pose.sitKnee = Math.PI / 2 - 0.15 * hk; pose.bend = 0.12 + 0.3 * hk; pose.crouch = 0;
        pose.look = P.side * (0.7 + Math.sin(tm * 0.27 + i * 2) * 0.4);
      } else if (P.kind === 'brace') { pose.crouch = 0.9; pose.bend = 0.4; }
      else if (P.kind === 'stand') { pose.crouch = 0.15; pose.bend = 0.05; }
      else if (P.kind === 'grind' || P.kind === 'tail') { pose.crouch = 0.35; pose.bend = 0.5; }
      else if (P.kind === 'mast') { pose.crouch = 0.1; pose.bend = 0; }
      else if (P.kind === 'hatch') { pose.crouch = 0.6; pose.bend = 0.7; }
      else if (P.kind === 'bow') { pose.crouch = 0.85; pose.bend = 0.5; }
      else if (P.kind === 'pull') { const st = Math.sin(tm * 8.2 + i); pose.crouch = 0.35 + 0.1 * st; pose.bend = 0.35 + 0.15 * st; }
      else if (P.kind === 'call') { pose.crouch = 0.12; pose.bend = 0.05; pose.look = Math.sin(tm * 0.45) > 0.75 ? 1.3 : Math.sin(tm * 0.9) * 0.15; }
      else if (P.kind === 'spot') { pose.crouch = 0.2; pose.bend = -0.1; pose.nod = -0.6; }
      else if (P.kind === 'cheer') { pose.crouch = 0.05; pose.bend = -0.15; pose.nod = -0.3; pose.look = Math.sin(tm * 1.3 + i) * 0.5; }
      // le dos du marin assis : point de repère pour placer les mains
      const fwd = (k: number, out: T.Vector3) => out.set(-Math.sin(m.yaw) * k, 0, -Math.cos(m.yaw) * k);
      const seatY = y + 0.1;
      if (!walking && b.knock > 0) {
        pose.handL = W(m.x - 0.3, y + 0.5, z - 0.2, this.v); pose.handR = W(m.x + 0.3, y + 0.5, z - 0.2, this.v2);
      } else if (!walking && i === 0 && P.kind === 'in') {
        // barreur : le stick part du bout de la barre vers sa main
        parts.tillerExt.getWorldPosition(this.v3);
        const f = fwd(0.28, this.v2);
        const grip = W(m.x + f.x - P.side * 0.12, seatY + 0.48 - 0.18 * hk, z + f.z + 0.12, this.v);
        const dir = this.v2.copy(grip).sub(this.v3), len = dir.length(); dir.normalize();
        const pq = parts.tillerExt.parent!.getWorldQuaternion(this.q).invert();
        parts.tillerExt.quaternion.setFromUnitVectors(this.up, dir.clone().applyQuaternion(pq));
        grip.copy(this.v3).addScaledVector(dir, Math.min(len, EXT_L - 0.05));
        const other = W(m.x - P.side * 0.3, seatY + 0.18, z - 0.28, this.v2);
        if (P.side < 0) { pose.handR = grip; pose.handL = other; } else { pose.handL = grip; pose.handR = other; }
      } else if (!walking && i === 1 && (P.kind === 'in' || P.kind === 'stand')) {
        // régleur de GV : l'écoute en main ; il pompe quand on borde, il tire la bôme à l'empannage
        const pump = this.mainT > 0 || (this.manT < 2.5 && !this.gybe) ? Math.sin(tm * 8) * 0.14 : Math.sin(tm * 1.3) * 0.02;
        const f = fwd(0.32, this.v3);
        const hy = P.kind === 'stand' ? y + 1.55 : seatY + 0.42 + pump;
        const sweep = this.gybe && P.kind === 'stand' ? s * 0.55 * (1 - 2 * clamp(this.manT / 1.1, 0, 1)) : 0;
        const hx = P.kind === 'stand' ? m.x + sweep : m.x + f.x, hz = P.kind === 'stand' ? z - 0.15 : z + f.z;
        this.mainTail.set(hx, hy - 0.05, hz);
        pose.handL = W(hx - 0.06, hy + pump * 0.5, hz, this.v); pose.handR = W(hx + 0.06, hy - pump * 0.5, hz, this.v2);
        if (P.kind === 'in') pose.look = -P.side * 0.6 + Math.sin(tm * 0.4) * 0.25; // il regarde sa grand-voile
      } else if (!walking && i === 2 && (P.kind === 'in' || P.kind === 'out')) {
        // régleur : écoute de foc (passée au winch sous le vent) ou écoute de spi, toujours jouée
        const play = spiUp ? Math.sin(tm * 3.1) * 0.08 + (this.headT > 0 ? Math.sin(tm * 9) * 0.12 : 0) : this.headT > 0 ? Math.sin(tm * 8) * 0.1 : 0;
        const f = fwd(0.3, this.v3);
        const hx = m.x + f.x, hy = seatY + 0.38 + play, hz = z + f.z;
        this.sheetTail.set(hx, hy, hz); this.sheetHeld = true;
        pose.handL = W(hx - 0.05, hy + play, hz - 0.05, this.v);
        pose.handR = P.kind === 'out' && !spiUp ? W(m.x, y + 0.55, z + 0.25, this.v2) : W(hx + 0.05, hy - play, hz + 0.05, this.v2);
        if (spiUp) pose.look = P.kind === 'out' ? P.side * 0.9 : -P.side * 0.9; // il ne quitte pas le spi des yeux
      } else if (!walking && (P.kind === 'grind')) {
        // manivelle sur le winch sous le vent
        const h = parts.handles[P.side > 0 ? 1 : 0]; h.visible = true;
        this.crank += dt * 8; h.rotation.y = this.crank;
        for (const wch of parts.winches) if (wch.sx === P.side) wch.g.rotation.y += dt * 3.5;
        h.children[1].getWorldPosition(this.v); pose.handL = this.v; pose.handR = this.v2.copy(this.v).add(this.v3.set(0, 0.04, 0));
        this.sheetTail.set(P.side * (WINCHES[0].x - 0.15), deckY(0.7, 0.6) + 0.1, HZ(0.71)); this.sheetHeld = true;
      } else if (!walking && P.kind === 'tail') {
        // il reprend le bout à pleines mains, les mains alternent entre le winch et le corps
        const wx = P.side * WINCHES[0].x, wy = deckY(WINCHES[0].t, WINCHES[0].x / HW(WINCHES[0].t)) + 0.25, wz = HZ(WINCHES[0].t);
        const ph = tm * 6, a = (Math.sin(ph) + 1) / 2, c = (Math.sin(ph + Math.PI) + 1) / 2;
        pose.handL = W(wx + (m.x - wx) * a * 0.7, wy - a * 0.2, wz + 0.1, this.v);
        pose.handR = W(wx + (m.x - wx) * c * 0.7, wy - c * 0.2, wz - 0.1, this.v2);
        for (const wch of parts.winches) if (wch.sx === P.side) wch.g.rotation.y += dt * 2;
        this.sheetTail.set(wx + (m.x - wx) * 0.6, wy - 0.15, wz); this.sheetHeld = true;
        // début de virement : il largue l'ancienne écoute sur l'autre winch, bras tendu à travers le cockpit
        if (i === 2 && !this.gybe && this.manT < 0.55) pose.handR = W(-wx * 0.55, wy + 0.05, wz, this.v2);
      } else if (!walking && P.kind === 'mast') {
        // drisse : bras en l'air puis tirés vers le bas, en alternance
        const ph = tm * 5.5, a = (Math.sin(ph) + 1) / 2, c = 1 - a;
        const mx = 0.05 * P.side, mz = MAST_Z + 0.12;
        pose.handL = W(mx - 0.05, DECK + 0.9 + a * 1.1, mz, this.v); pose.handR = W(mx + 0.05, DECK + 0.9 + c * 1.1, mz, this.v2);
        pose.bend = 0.15 * a; pose.crouch = 0.1 + 0.25 * c; pose.look = Math.sin(tm * 0.8) * 0.2;
      } else if (!walking && P.kind === 'hatch') {
        // il ramène le spi dans le capot : brassées alternées
        const ph = tm * 5, a = (Math.sin(ph) + 1) / 2, c = 1 - a, hz = HZ(0.2);
        pose.handL = W(-0.12, deckY(0.2, 0) + 0.15 + a * 0.75, hz - 0.2 - a * 0.25, this.v);
        pose.handR = W(0.12, deckY(0.2, 0) + 0.15 + c * 0.75, hz - 0.2 - c * 0.25, this.v2);
      } else if (!walking && P.kind === 'bow') {
        const ph = tm * 3, a = Math.sin(ph) * 0.12;
        pose.handL = W(-0.18, deckY(0.04, 0) + 0.12 + a, HZ(0.035), this.v); pose.handR = W(0.18, deckY(0.04, 0) + 0.12 - a, HZ(0.035), this.v2);
      } else if (!walking && P.kind === 'pull') {
        // reprise à la main : brassées alternées, une main va chercher le bout loin devant pendant que l'autre ramène
        const sp = this.pullSrc(P, parts, this.v3);
        const bx = m.x, by = y + 0.95 - 0.3 * pose.crouch, bz = z;
        const ddx = sp.x - bx, ddy = sp.y - by, ddz = sp.z - bz, dl = Math.hypot(ddx, ddy, ddz) || 1, reach = Math.min(0.7, dl);
        const rx = bx + ddx / dl * reach, ry = by + ddy / dl * reach, rz = bz + ddz / dl * reach;
        const ph = tm * 8.2 + i, a = (Math.sin(ph) + 1) / 2, c = 1 - a, liftA = Math.max(0, Math.cos(ph)) * 0.12, liftC = Math.max(0, -Math.cos(ph)) * 0.12;
        pose.handL = W(bx + (rx - bx) * a - 0.06, by + (ry - by) * a + liftA, bz + (rz - bz) * a, this.v);
        pose.handR = W(bx + (rx - bx) * c + 0.06, by + (ry - by) * c + liftC, bz + (rz - bz) * c, this.v2);
        // le bout passe par la main qui tire (la plus proche de l'origine)
        const k = Math.max(a, c), tail = this.v3.set(bx + (rx - bx) * k, by + (ry - by) * k - 0.04, bz + (rz - bz) * k);
        if (P.rope === 'main') this.mainTail.copy(tail); else { this.sheetTail.copy(tail); this.sheetHeld = true; }
      } else if (!walking && P.kind === 'call') {
        // à l'étrave : une main sur l'étai, l'autre annonce la distance (bras tendu), moulinets à la fin
        const sz = HZ(0) + 0.15, k = 1.25 / 11;
        pose.handL = W(-0.03, deckY(0, 0) + 0.12 + 1.25, sz + (MAST_Z - sz) * k, this.v);
        const last = this.rt > -10, wave = Math.sin(tm * 7);
        pose.handR = last ? W(m.x + 0.25, y + 1.75 + wave * 0.2, z - 0.15 + wave * 0.25, this.v2)
          : W(m.x + 0.3, y + 1.35 + clamp(-this.rt / 60, 0, 1) * 0.35, z - 0.55, this.v2);
      } else if (!walking && P.kind === 'spot') {
        // au pied de mât, il guide le spi qui passe devant l'étai
        const w2 = Math.sin(tm * 3) * 0.1;
        pose.handL = W(m.x - 0.15, y + 1.95 + w2, z - 0.35, this.v); pose.handR = W(m.x + 0.2, y + 1.8 - w2, z - 0.5, this.v2);
      } else if (!walking && P.kind === 'cheer') {
        const w2 = Math.sin(tm * 6 + i), w3 = Math.sin(tm * 6 + i + 1.5);
        pose.handL = W(m.x - 0.28, y + 2.0 + w2 * 0.12, z - 0.05, this.v); pose.handR = W(m.x + 0.28, y + 2.0 + w3 * 0.12, z - 0.05, this.v2);
      } else if (!walking && P.kind === 'out' && i === 3 && ((tm + 5) % 16) < 1.7) {
        // il annonce une risée : bras tendu au vent, regard au loin
        pose.handL = W(m.x, y + 0.5, z - 0.3, this.v);
        pose.handR = W(m.x + P.side * 0.9, y + 1.05, z - 0.45, this.v2);
        pose.look = 0.25;
      } else if (!walking && P.kind === 'out') {
        // au rappel : une main sur la filière, l'autre sur la cuisse
        pose.handL = W(m.x, y + 0.5, z - 0.3, this.v); pose.handR = W(m.x, y + 0.5, z + 0.3, this.v2);
      }
      if (walking && i === 0) {
        // le barreur garde le stick en main en traversant (il passe derrière la barre)
        pose.handL = null;
      }
      S.update(pose);
    });
    // écoute de spi ou de foc tenue à la main par le régleur : sinon, elle repart au winch
    if (!this.sheetHeld) this.sheetTail.set(-s * WINCHES[0].x * 0.7, deckY(0.72, 0.5) + 0.05, HZ(0.72));
  }
}
