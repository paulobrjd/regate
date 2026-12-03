// Classes de bateaux : monotype côtier à 4 équipiers (par défaut), IMOCA 60 à foils et trimaran Ultim, en solitaire.
// Le moteur est générique : une autre classe = une autre fiche.
import type { PolarTable } from './polar';

export interface SailDef {
  id: string;
  /** Nom affiché. */
  name: string;
  area: number; // m²
  /** Coefficient de portance maximal et incidence optimale (°). */
  clmax: number; aopt: number;
  /** Traînée de profil. */
  cd0: number;
  /** Hauteur du centre de poussée au-dessus de l'eau (m). */
  ce: number;
  /** Angle d'écoute (° par rapport à l'axe) écoute bordée / choquée en grand. */
  dmin: number; dmax: number;
  /** En dessous de cet angle de vent apparent (°), la voile se dégonfle. */
  awaMin: number;
  /** Durée d'un changement vers cette voile (s, en solitaire, énergie pleine). */
  change: number;
  /** Couleur (voiles de portant). */
  color?: string;
}

export interface BoatClass {
  id: string; name: string;
  loa: number; beam: number; lwl: number;
  /** Déplacement lège (kg), dont le bulbe. */
  mass: number;
  bulb: number; keelDepth: number; keelMax: number; keelTime: number;
  /** Hauteur métacentrique de forme (m). */
  gm: number;
  ballastMax: number; ballastY: number; ballastFill: number; ballastTransfer: number;
  foilArea: number; foilCl: number; foilLever: number; foilTime: number;
  /** Surface latérale anti-dérive (quille + safrans) (m²). */
  latArea: number;
  /** Surface de fardage (m², coefficient de traînée inclus). */
  windage: number;
  wetted: number; cf: number; waveA: number;
  rudLen: number; rudArea: number;
  main: SailDef;
  /** Ris : facteur de surface et de hauteur du centre de poussée, durée pour prendre ce ris. */
  reefs: { area: number; ce: number; time: number }[];
  heads: SailDef[];
  polar: PolarTable;
  /** Dimensions pour le rendu. */
  mastH: number; boomL: number;
  /** Équipage au rappel : nombre, masse totale (kg), bras de levier au rappel (m). */
  crew?: { n: number; mass: number; arm: number };
  /**
   * Multicoque : bras de levier du flotteur sous le vent (m) et gîte (°) à laquelle la coque centrale décolle.
   * Le redressement monte très vite jusqu'à cette gîte, puis plafonne : au-delà, le bateau chavire.
   */
  multi?: { arm: number; fly: number };
  /** Systèmes de course au large (quille pendulaire, foils, ballasts) présents ? */
  systems: boolean;
  /** Texte de présentation. */
  desc: string;
}

// Polaire approximative d'un IMOCA à foils de dernière génération (nds).
const TWS = [6, 8, 10, 12, 14, 16, 20, 25, 30];
const TWA = [0, 30, 38, 45, 52, 60, 75, 90, 110, 120, 135, 150, 165, 180];
const V: number[][] = [
  /*   0 */[0, 0, 0, 0, 0, 0, 0, 0, 0],
  /*  30 */[2.2, 3.0, 3.6, 4.0, 4.3, 4.5, 4.7, 4.8, 4.6],
  /*  38 */[4.6, 6.0, 7.0, 7.7, 8.2, 8.5, 8.9, 9.0, 8.7],
  /*  45 */[6.0, 7.6, 8.8, 9.6, 10.2, 10.6, 11.0, 11.2, 10.8],
  /*  52 */[7.0, 8.8, 10.0, 11.0, 11.8, 12.4, 13.0, 13.2, 12.8],
  /*  60 */[7.8, 9.8, 11.4, 12.8, 14.0, 15.0, 16.0, 16.4, 16.0],
  /*  75 */[9.0, 11.4, 13.6, 16.0, 18.4, 20.2, 22.0, 22.5, 22.0],
  /*  90 */[9.5, 12.0, 14.8, 18.0, 21.0, 23.2, 25.5, 26.5, 26.0],
  /* 110 */[9.6, 12.4, 15.6, 19.0, 22.0, 24.4, 27.0, 28.5, 28.0],
  /* 120 */[9.2, 12.0, 15.2, 18.6, 21.6, 24.0, 27.0, 28.5, 28.5],
  /* 135 */[8.2, 10.8, 13.6, 16.6, 19.4, 22.0, 25.0, 27.0, 27.5],
  /* 150 */[6.8, 9.0, 11.4, 14.0, 16.6, 19.0, 22.0, 24.5, 25.5],
  /* 165 */[4.8, 6.3, 7.9, 9.6, 11.3, 13.0, 16.0, 19.0, 20.5],
  /* 180 */[3.9, 5.1, 6.4, 7.7, 9.0, 10.4, 13.0, 16.0, 17.5],
];

export const IMOCA: BoatClass = {
  id: 'imoca', name: 'IMOCA 60',
  loa: 18.28, beam: 5.6, lwl: 17.5,
  mass: 8000, bulb: 3300, keelDepth: 4.6, keelMax: 38, keelTime: 12,
  gm: 2.0,
  ballastMax: 1300, ballastY: 2.5, ballastFill: 50, ballastTransfer: 30,
  foilArea: 1.1, foilCl: 0.38, foilLever: 3.4, foilTime: 10,
  latArea: 3.2,
  windage: 9,
  wetted: 32, cf: 0.0036, waveA: 0.10,
  rudLen: 7.5, rudArea: 0.6,
  main: { id: 'GV', name: 'Grand-voile', area: 150, clmax: 1.4, aopt: 16, cd0: 0.05, ce: 11.5, dmin: -8, dmax: 88, awaMin: 0, change: 0 },
  reefs: [
    { area: 1, ce: 1, time: 0 },
    { area: 0.82, ce: 0.93, time: 60 },
    { area: 0.65, ce: 0.86, time: 60 },
    { area: 0.48, ce: 0.78, time: 70 },
  ],
  heads: [
    { id: 'J1', name: 'J1 (grand foc)', area: 100, clmax: 1.35, aopt: 17, cd0: 0.04, ce: 9, dmin: 9, dmax: 42, awaMin: 18, change: 50 },
    { id: 'J2', name: 'J2 (foc moyen)', area: 75, clmax: 1.32, aopt: 17, cd0: 0.04, ce: 8.2, dmin: 9, dmax: 42, awaMin: 18, change: 50 },
    { id: 'J3', name: 'J3 (trinquette)', area: 45, clmax: 1.28, aopt: 17, cd0: 0.04, ce: 6.8, dmin: 10, dmax: 42, awaMin: 18, change: 45 },
    { id: 'C0', name: 'Code 0', area: 185, clmax: 1.25, aopt: 20, cd0: 0.05, ce: 10.5, dmin: 14, dmax: 65, awaMin: 32, change: 60, color: '#e9eef2' },
    { id: 'A3', name: 'Gennaker A3', area: 290, clmax: 1.5, aopt: 26, cd0: 0.08, ce: 12.5, dmin: 22, dmax: 115, awaMin: 58, change: 75, color: '#ff6a1f' },
  ],
  polar: { tws: TWS, twa: TWA, v: V },
  mastH: 29, boomL: 7.2,
  systems: true,
  desc: 'IMOCA 60 à foils · 18,28 m · 8 t · quille pendulaire · en solitaire',
};

// Monotype côtier de 10 m à spi asymétrique (polaire approximative, nds).
const VC: number[][] = [
  /*   0 */[0, 0, 0, 0, 0, 0, 0, 0, 0],
  /*  30 */[2.0, 2.6, 3.1, 3.4, 3.6, 3.7, 3.8, 3.8, 3.6],
  /*  38 */[4.3, 5.2, 5.9, 6.3, 6.5, 6.6, 6.7, 6.7, 6.4],
  /*  45 */[5.1, 6.1, 6.7, 7.1, 7.3, 7.4, 7.5, 7.5, 7.2],
  /*  52 */[5.6, 6.6, 7.2, 7.6, 7.8, 7.9, 8.1, 8.1, 7.8],
  /*  60 */[6.0, 7.0, 7.7, 8.1, 8.4, 8.6, 8.9, 9.0, 8.7],
  /*  75 */[6.5, 7.7, 8.6, 9.3, 10.0, 10.7, 11.8, 12.6, 12.2],
  /*  90 */[6.9, 8.3, 9.5, 10.6, 11.7, 12.9, 14.6, 15.6, 15.0],
  /* 110 */[7.1, 8.7, 10.2, 11.9, 13.5, 15.1, 17.2, 18.4, 17.8],
  /* 120 */[6.9, 8.5, 10.1, 11.9, 13.7, 15.4, 17.6, 19.0, 18.6],
  /* 135 */[6.1, 7.7, 9.3, 11.1, 12.9, 14.7, 17.1, 18.7, 18.6],
  /* 150 */[5.1, 6.5, 7.9, 9.3, 10.9, 12.5, 15.1, 17.1, 17.4],
  /* 165 */[4.3, 5.5, 6.7, 7.9, 9.1, 10.5, 12.9, 15.1, 15.6],
  /* 180 */[3.9, 5.0, 6.1, 7.2, 8.3, 9.5, 11.7, 13.9, 14.6],
];

export const COTIER: BoatClass = {
  id: 'cotier', name: 'Monotype côtier 10 m',
  loa: 10, beam: 3.0, lwl: 9.2,
  mass: 2100, bulb: 900, keelDepth: 2.2, keelMax: 0, keelTime: 12,
  gm: 1.5,
  ballastMax: 0, ballastY: 1, ballastFill: 50, ballastTransfer: 30,
  foilArea: 0, foilCl: 0, foilLever: 1, foilTime: 10,
  latArea: 1.25,
  windage: 2.6,
  wetted: 17, cf: 0.0036, waveA: 0.11,
  rudLen: 4.0, rudArea: 0.28,
  main: { id: 'GV', name: 'Grand-voile', area: 42, clmax: 1.4, aopt: 16, cd0: 0.05, ce: 6.2, dmin: -6, dmax: 85, awaMin: 0, change: 0 },
  reefs: [
    { area: 1, ce: 1, time: 0 },
    { area: 0.8, ce: 0.9, time: 25 },
  ],
  heads: [
    { id: 'F1', name: 'Foc médium', area: 29, clmax: 1.35, aopt: 17, cd0: 0.04, ce: 4.6, dmin: 9, dmax: 42, awaMin: 18, change: 16 },
    { id: 'F2', name: 'Foc de brise', area: 22, clmax: 1.3, aopt: 17, cd0: 0.04, ce: 4.1, dmin: 10, dmax: 42, awaMin: 18, change: 16 },
    { id: 'SPI', name: 'Spi asymétrique', area: 115, clmax: 1.5, aopt: 26, cd0: 0.08, ce: 6.6, dmin: 22, dmax: 115, awaMin: 58, change: 12, color: '#ff6a1f' },
  ],
  polar: { tws: TWS, twa: TWA, v: VC },
  mastH: 14.2, boomL: 4.3,
  crew: { n: 4, mass: 340, arm: 1.55 },
  systems: false,
  desc: 'Monotype côtier · 10 m · 2,1 t · spi asymétrique · 4 équipiers',
};

// Trimaran Ultim de 32 m à foils, en solitaire (polaire approximative, nds).
const VU: number[][] = [
  /*   0 */[0, 0, 0, 0, 0, 0, 0, 0, 0],
  /*  30 */[5.5, 7.0, 8.5, 9.5, 10.0, 10.5, 10.5, 10.0, 9.0],
  /*  38 */[10.0, 12.5, 15.0, 17.0, 18.5, 19.5, 19.5, 17.0, 14.5],
  /*  45 */[12.0, 15.0, 18.0, 21.0, 23.0, 24.5, 25.0, 21.0, 18.0],
  /*  52 */[13.5, 17.0, 20.5, 24.0, 26.5, 28.0, 28.5, 25.5, 22.0],
  /*  60 */[15.0, 19.0, 23.5, 27.5, 30.5, 32.0, 33.0, 31.0, 27.0],
  /*  75 */[16.5, 21.5, 27.0, 32.0, 35.5, 37.0, 38.0, 36.0, 32.0],
  /*  90 */[17.0, 22.5, 28.5, 34.0, 38.0, 40.0, 41.0, 39.0, 35.0],
  /* 110 */[17.0, 23.0, 29.5, 35.0, 39.0, 41.0, 42.0, 40.0, 36.0],
  /* 120 */[16.5, 22.5, 29.0, 34.5, 38.5, 40.5, 42.0, 40.5, 37.0],
  /* 135 */[15.0, 20.5, 26.5, 32.0, 36.0, 38.5, 40.0, 39.0, 36.0],
  /* 150 */[12.5, 17.5, 23.0, 28.0, 32.0, 34.5, 36.5, 36.0, 34.0],
  /* 165 */[7.0, 9.0, 11.0, 13.0, 15.0, 17.0, 21.0, 25.0, 27.0],
  /* 180 */[5.0, 6.5, 8.0, 9.5, 11.0, 13.0, 16.0, 20.0, 23.0],
];

export const ULTIM: BoatClass = {
  id: 'ultim', name: 'Ultim 32/23',
  loa: 32, beam: 23, lwl: 32,
  mass: 15000, bulb: 0, keelDepth: 0, keelMax: 0, keelTime: 12,
  gm: 0,
  ballastMax: 0, ballastY: 1, ballastFill: 50, ballastTransfer: 30,
  foilArea: 3.2, foilCl: 0.35, foilLever: 10.5, foilTime: 12,
  latArea: 4.5,
  windage: 26,
  wetted: 48, cf: 0.0034, waveA: 0.05,
  rudLen: 13, rudArea: 1.1,
  main: { id: 'GV', name: 'Grand-voile', area: 400, clmax: 1.4, aopt: 15, cd0: 0.045, ce: 17, dmin: -6, dmax: 70, awaMin: 0, change: 0 },
  reefs: [
    { area: 1, ce: 1, time: 0 },
    { area: 0.8, ce: 0.92, time: 90 },
    { area: 0.62, ce: 0.84, time: 90 },
    { area: 0.45, ce: 0.75, time: 100 },
  ],
  heads: [
    { id: 'J1', name: 'J1 (grand foc)', area: 210, clmax: 1.35, aopt: 16, cd0: 0.04, ce: 12, dmin: 8, dmax: 40, awaMin: 16, change: 70 },
    { id: 'J2', name: 'J2 (foc moyen)', area: 150, clmax: 1.32, aopt: 16, cd0: 0.04, ce: 11, dmin: 8, dmax: 40, awaMin: 16, change: 70 },
    { id: 'J3', name: 'J3 (trinquette)', area: 85, clmax: 1.28, aopt: 16, cd0: 0.04, ce: 9.5, dmin: 9, dmax: 40, awaMin: 16, change: 60 },
    { id: 'J0', name: 'J0 (gennaker de reaching)', area: 330, clmax: 1.3, aopt: 19, cd0: 0.05, ce: 13.5, dmin: 12, dmax: 60, awaMin: 26, change: 90, color: '#e9eef2' },
  ],
  polar: { tws: TWS, twa: TWA, v: VU },
  mastH: 35, boomL: 11,
  multi: { arm: 10.5, fly: 6 },
  systems: true,
  desc: 'Trimaran Ultim · 32 m × 23 m · 15 t · vole sur ses foils · en solitaire',
};

export const CLASSES: Record<string, BoatClass> = { cotier: COTIER, imoca: IMOCA, ultim: ULTIM };
export const classById = (id: string | undefined): BoatClass => CLASSES[id ?? ''] ?? COTIER;
