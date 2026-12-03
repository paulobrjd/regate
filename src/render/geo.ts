// Géométrie de rendu propre à chaque bateau : forme du pont, emplacements (mât, winchs, chariot), voiles.
// Le moteur de rendu ne connaît que cette fiche : IMOCA et monotype côtier partagent le même code.
import * as I from './imoca';

/**
 * Géométrie des voiles d'avant (m) : recul du point d'amure, hauteur de tête, longueur de bordure, hauteur du
 * point d'écoute, report latéral, creux (fraction de la corde), position du creux, vrillage (rad), flèche de
 * guindant, avancée du guindant, rond/creux de chute, rond de bordure, répartition de la chute.
 */
export interface SailGeo { tz: number; head: number; foot: number; clewH: number; out: number; camber: number; draft: number; twist: number; sag: number; luffFwd: number; leech: number; footRound: number; leechPow: number }

export interface Geo {
  L: number;
  HZ(t: number): number; HW(t: number): number; deckY(t: number, w: number): number;
  MAST_Z: number; DECK: number;
  WINCHES: { x: number; t: number; r: number }[];
  TRAV_T: number; EXT_L: number;
  /** Hauteur de la tête de mât au-dessus de DECK, recul de la tête des voiles d'avant devant le mât. */
  mastTop: number; headFwd: number;
  /** Grand-voile : corde au pied et en tête, hauteur selon le nombre de ris. */
  mainFoot: number; mainTop: number; reefH: number[];
  /** Mât-aile pivotant ? */
  wingMast: boolean;
  /** Distance du point d'écoute de GV sur la bôme. */
  sheetOnBoom: number;
  sails: Record<string, SailGeo>;
  /** Voiles « larges » (sur bout-dehors, écoutes menées loin derrière). */
  big: string[];
  /** Point de tire des écoutes de voile d'avant (t, fraction de la demi-largeur), pour les voiles normales et larges. */
  lead: { t: number; k: number }; leadBig: { t: number; k: number };
  /** Postes du skipper en solitaire : barre (x, t), colonne de moulin à café (t), winch où il reprend l'écoute (x, t). */
  sk?: { helmX: number; helmT: number; pedT: number; trimX: number; trimT: number };
  /** Position (x, y) d'un foil selon qu'il est sorti (d = 1) ou rentré (d = 0) ; sinon il coulisse en travers (IMOCA). */
  foilPos?: (sx: number, d: number) => [number, number];
  /** Multicoque : écartement du flotteur (le bateau pivote sur le flotteur sous le vent) et hauteur de vol sur les foils (m). */
  multiArm?: number; flyH?: number;
}

export const IMOCA_GEO: Geo = {
  L: I.L, HZ: I.HZ, HW: I.HW, deckY: I.deckY, MAST_Z: I.MAST_Z, DECK: I.DECK, WINCHES: I.WINCHES, TRAV_T: I.TRAV_T, EXT_L: I.EXT_L,
  mastTop: 29, headFwd: 0.5, mainFoot: 7.0, mainTop: 2.9, reefH: [27, 23.5, 20, 16.5], wingMast: true, sheetOnBoom: 6.6,
  sails: {
    J1: { tz: 0.1, head: 24.8, foot: 7.6, clewH: 0.45, out: 1, camber: 0.11, draft: 0.38, twist: 0.2, sag: 0.35, luffFwd: 0, leech: -0.015, footRound: 0.35, leechPow: 1 },
    J2: { tz: 0.3, head: 22.5, foot: 6.4, clewH: 0.9, out: 1, camber: 0.1, draft: 0.38, twist: 0.2, sag: 0.28, luffFwd: 0, leech: -0.02, footRound: 0.25, leechPow: 1 },
    J3: { tz: 2.6, head: 17.3, foot: 4.5, clewH: 1.5, out: 1, camber: 0.09, draft: 0.4, twist: 0.18, sag: 0.18, luffFwd: 0, leech: 0, footRound: 0.15, leechPow: 1 },
    C0: { tz: -2.3, head: 28.3, foot: 10.5, clewH: 1.1, out: 1, camber: 0.07, draft: 0.33, twist: 0.32, sag: 0.08, luffFwd: 0, leech: 0.03, footRound: 0.3, leechPow: 0.9 },
    A3: { tz: -2.3, head: 28.3, foot: 13, clewH: 2.3, out: 1.15, camber: 0.2, draft: 0.46, twist: 0.38, sag: 1.6, luffFwd: 1.8, leech: 0.12, footRound: 1.1, leechPow: 0.75 },
  },
  big: ['C0', 'A3'], lead: { t: 0.5, k: 0.8 }, leadBig: { t: 0.72, k: 0.96 },
  sk: { helmX: 1.55, helmT: 0.905, pedT: 0.835, trimX: 1.3, trimT: 0.84 },
};
