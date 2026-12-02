// Voiles du monotype côtier : laminé clair à fibres de reprise d'efforts, laizes horizontales cousues,
// renforts superposés aux points d'amure, d'écoute et de drisse, goussets de lattes, ris, penons de chute,
// fenêtre transparente dans le foc, spi en nylon à laizes tri-radiales. Variante « Cirés de Purpan ».
// Repère de texture : u = 0 au guindant → 1 à la chute ; haut de l'image = tête de la voile.
import * as T from 'three';
import { drawPurpanLogo, isPurpan, PURPAN } from './purpan';

type Ctx = CanvasRenderingContext2D;
const tex = (c: HTMLCanvasElement) => { const t = new T.CanvasTexture(c); t.anisotropy = 8; return t; };

/** Couture : double piqûre en pointillés le long d'une polyligne. */
function seam(x: Ctx, pts: number[][], a = 'rgba(40,50,60,.28)', w = 2): void {
  x.save(); x.strokeStyle = a; x.lineWidth = w;
  for (const off of [-3, 3]) {
    x.setLineDash([7, 5]); x.beginPath();
    pts.forEach(([px, py], i) => i ? x.lineTo(px, py + off) : x.moveTo(px, py + off)); x.stroke();
  }
  x.setLineDash([]); x.strokeStyle = 'rgba(0,0,0,.08)'; x.lineWidth = 1; x.beginPath();
  pts.forEach(([px, py], i) => i ? x.lineTo(px, py) : x.moveTo(px, py)); x.stroke();
  x.restore();
}
/** Renfort en éventail à un coin : couches superposées, chacune piquée sur son bord. */
function patch(x: Ctx, cx: number, cy: number, r: number, a0: number, a1: number, layers = 3, fill = 'rgba(205,210,214,.55)'): void {
  for (let k = layers; k >= 1; k--) {
    const rr = r * k / layers;
    x.fillStyle = fill; x.beginPath(); x.moveTo(cx, cy);
    for (let i = 0; i <= 12; i++) { const a = a0 + (a1 - a0) * i / 12, w = 1 + 0.12 * Math.sin(i * 1.7); x.lineTo(cx + Math.cos(a) * rr * w, cy + Math.sin(a) * rr * w); }
    x.closePath(); x.fill();
    x.strokeStyle = 'rgba(40,50,60,.3)'; x.setLineDash([5, 4]); x.lineWidth = 1.5; x.stroke(); x.setLineDash([]);
  }
  // œillet inox
  x.fillStyle = '#9aa3aa'; x.beginPath(); x.arc(cx + Math.cos((a0 + a1) / 2) * 14, cy + Math.sin((a0 + a1) / 2) * 14, 9, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#4b555c'; x.beginPath(); x.arc(cx + Math.cos((a0 + a1) / 2) * 14, cy + Math.sin((a0 + a1) / 2) * 14, 4.5, 0, Math.PI * 2); x.fill();
}
/** Fond laminé : film clair, fils de chaîne courbes (lignes d'effort), voile de trame fine. */
function laminate(x: Ctx, W: number, H: number, base: string, fiber: string, from: number[][]): void {
  x.fillStyle = base; x.fillRect(0, 0, W, H);
  // grain léger
  x.fillStyle = 'rgba(0,0,0,.025)'; for (let i = 0; i < 1600; i++) x.fillRect(Math.random() * W, Math.random() * H, 2, 1);
  // trame en losanges très fine
  x.strokeStyle = 'rgba(0,0,0,.035)'; x.lineWidth = 1;
  for (let i = -H; i < W + H; i += 22) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i - H * 0.4, H); x.stroke(); x.beginPath(); x.moveTo(i, 0); x.lineTo(i + H * 0.4, H); x.stroke(); }
  // fils de reprise d'efforts qui rayonnent des coins
  x.strokeStyle = fiber; x.lineWidth = 1.6;
  for (const [cx, cy, n, spread, tx, ty] of from) {
    for (let i = 0; i <= n; i++) {
      const t = i / n, ex = tx + (Math.cos(spread * (t - 0.5) * 2) - 1) * W * 0.2 + (t - 0.5) * W * 1.1, ey = ty + (t - 0.5) * H * 0.6;
      x.beginPath(); x.moveTo(cx, cy); x.quadraticCurveTo((cx + ex) / 2 + (t - 0.5) * 60, (cy + ey) / 2, ex, ey); x.stroke();
    }
  }
}
/** Penon : petit brin de laine collé sur la voile (rouge à bâbord, vert à tribord : on en dessine un de chaque). */
function telltale(x: Ctx, px: number, py: number, s = 1): void {
  x.fillStyle = '#e53935'; x.fillRect(px, py - 2 * s, 34 * s, 4 * s);
  x.fillStyle = '#2e7d32'; x.fillRect(px, py + 4 * s, 34 * s, 4 * s);
  x.fillStyle = 'rgba(255,255,255,.8)'; x.beginPath(); x.arc(px, py + 2 * s, 6 * s, 0, Math.PI * 2); x.fill();
}

/** Grand-voile du monotype côtier. */
export function cotMainTex(num: string, col: string, name: string): T.CanvasTexture {
  const W = 1024, H = 2048, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d')!;
  const pur = isPurpan(col);
  laminate(x, W, H, pur ? '#f3f4f2' : '#e9ebe8', 'rgba(60,70,78,.13)', [[W, H, 26, 0.8, W * 0.3, H * 0.55], [0, 0, 18, 0.6, W * 0.6, H * 0.45]]);
  // laizes horizontales (coupe horizontale), perpendiculaires à la chute
  for (let k = 1; k < 14; k++) { const y = H - k * H / 14; seam(x, [[0, y + 18], [W * 0.5, y + 6], [W, y - 14]]); }
  // goussets de lattes depuis la chute : 3 lattes courtes, latte haute forcée sur toute la largeur
  const bat = [[0.18, 0.3], [0.38, 0.32], [0.58, 0.36], [0.8, 1]];
  for (const [v, len] of bat) {
    const y = H * (1 - v), x0 = W * (1 - len);
    x.save(); x.translate(0, y); x.rotate(-0.03);
    x.fillStyle = 'rgba(190,196,200,.75)'; x.fillRect(x0, -16, W - x0, 32);
    x.strokeStyle = 'rgba(40,50,60,.35)'; x.setLineDash([6, 4]); x.lineWidth = 1.5; x.strokeRect(x0 + 2, -14, W - x0 - 4, 28); x.setLineDash([]);
    x.fillStyle = 'rgba(30,36,42,.55)'; x.fillRect(x0 + 6, -5, W - x0 - 20, 10); // la latte, visible en transparence
    x.fillStyle = '#1e2429'; x.fillRect(W - 26, -12, 26, 24); // embout de gousset
    x.restore();
    telltale(x, W - 70, y - 40, 1.4); // penon de chute au bout de la latte
  }
  // ris : deux rangées de garcettes et leurs œillets de guindant/chute
  for (const v of [0.11, 0.22]) {
    const y = H * (1 - v);
    for (let i = 1; i < 10; i++) { x.fillStyle = '#5b646b'; x.beginPath(); x.arc(i * W / 10, y - i * 2, 6, 0, Math.PI * 2); x.fill(); x.fillStyle = 'rgba(255,255,255,.8)'; x.beginPath(); x.arc(i * W / 10, y - i * 2, 2.5, 0, Math.PI * 2); x.fill(); }
    patch(x, 0, y, 70, -0.9, 0.9, 2); patch(x, W, y - 20, 80, Math.PI - 0.9, Math.PI + 0.9, 2);
  }
  // renforts : amure (bas-guindant), écoute (bas-chute), tête (planche de tête)
  patch(x, 0, H, 230, -Math.PI / 2, 0, 4); patch(x, W, H, 260, Math.PI, Math.PI * 1.5, 4); patch(x, 0, 0, 260, 0, Math.PI / 2, 4);
  x.fillStyle = '#2b3237'; x.fillRect(0, 0, W * 0.9, 34); // planche de tête
  // ralingue de guindant, gaine de chute, bordure
  x.fillStyle = '#2f363b'; x.fillRect(0, 0, 18, H); x.fillStyle = '#5a636a'; x.fillRect(W - 10, 0, 10, H); x.fillRect(0, H - 14, W, 14);
  for (let y = 60; y < H; y += 110) { x.fillStyle = '#1a1f23'; x.fillRect(0, y, 24, 14); } // coulisseaux de mât
  if (pur) {
    // logo du club au milieu, numéro dessous, bande marine le long de la chute
    x.fillStyle = PURPAN; x.fillRect(W - 60, 0, 50, H);
    x.save(); x.translate(W * 0.47, H * 0.42); x.scale(1.9, 1); drawPurpanLogo(x, 0, 0, 380); x.restore();
    x.fillStyle = PURPAN; x.textAlign = 'center'; x.font = '800 230px "Barlow Condensed", sans-serif';
    x.save(); x.translate(W * 0.47, H * 0.7); x.scale(1.5, 1); x.fillText('FRA ' + num, 0, 0); x.restore();
  } else {
    // insigne de série en tête, numéro de voile, bande d'équipe et nom au-dessus de la bôme
    x.fillStyle = col; x.beginPath(); x.moveTo(W * 0.12, H * 0.08); x.lineTo(W * 0.32, H * 0.08); x.lineTo(W * 0.22, H * 0.03); x.fill();
    x.fillStyle = '#1b2328'; x.textAlign = 'center'; x.font = '800 210px "Barlow Condensed", sans-serif';
    x.save(); x.translate(W * 0.47, H * 0.47); x.scale(1.6, 1); x.fillText('FRA', 0, 0); x.restore();
    x.save(); x.translate(W * 0.47, H * 0.62); x.scale(1.6, 1); x.font = '800 300px "Barlow Condensed", sans-serif'; x.fillText(num, 0, 0); x.restore();
    x.fillStyle = col; x.fillRect(0, H * 0.84, W, 90);
    x.fillStyle = '#fff'; x.font = '800 70px "Barlow Condensed", sans-serif'; x.save(); x.translate(W * 0.45, H * 0.84 + 68); x.scale(1.4, 1); x.fillText(name.toUpperCase().slice(0, 14), 0, 0); x.restore();
  }
  return tex(c);
}

/** Voiles d'avant (F1, F2) et spi asymétrique du monotype côtier. */
export function cotHeadTex(id: string, col: string): T.CanvasTexture {
  const pur = isPurpan(col);
  if (id === 'SPI') return spiTex(col, pur);
  const W = 1024, H = 1024, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d')!;
  laminate(x, W, H, id === 'F2' ? '#dfe3e5' : '#eceeec', 'rgba(60,70,78,.12)', [[W, H, 22, 0.7, W * 0.25, H * 0.5], [0, 0, 14, 0.5, W * 0.6, H * 0.6]]);
  // laizes perpendiculaires à la chute (qui monte du point d'écoute en bas à droite vers la tête en haut à gauche)
  for (let k = 1; k < 9; k++) { const y = H - k * H / 9; seam(x, [[0, y - 60], [W, y + 70]]); }
  // fenêtre transparente basse, côté guindant : on voit la mer au travers
  x.save(); x.globalCompositeOperation = 'destination-out'; x.fillStyle = 'rgba(0,0,0,.7)';
  x.beginPath(); x.moveTo(W * 0.12, H * 0.72); x.lineTo(W * 0.48, H * 0.76); x.lineTo(W * 0.46, H * 0.9); x.lineTo(W * 0.1, H * 0.86); x.closePath(); x.fill(); x.restore();
  x.strokeStyle = 'rgba(40,50,60,.45)'; x.lineWidth = 6; x.beginPath(); x.moveTo(W * 0.12, H * 0.72); x.lineTo(W * 0.48, H * 0.76); x.lineTo(W * 0.46, H * 0.9); x.lineTo(W * 0.1, H * 0.86); x.closePath(); x.stroke();
  // penons de guindant (trois paires) et de chute
  for (const v of [0.25, 0.5, 0.72]) telltale(x, W * 0.1, H * (1 - v), 1.3);
  // petites lattes de chute
  for (const v of [0.3, 0.55, 0.78]) { const y = H * (1 - v); x.fillStyle = 'rgba(30,36,42,.45)'; x.fillRect(W - 110, y - 6, 110, 12); x.strokeStyle = 'rgba(40,50,60,.3)'; x.strokeRect(W - 116, y - 12, 116, 24); }
  // renforts aux trois coins, gaines
  patch(x, 0, H, 200, -Math.PI / 2, 0, 3); patch(x, W, H, 220, Math.PI, Math.PI * 1.5, 4); patch(x, 0, 0, 200, 0, Math.PI / 2, 3);
  x.fillStyle = '#2f363b'; x.fillRect(0, 0, 22, H); // guindant (mousquetons sur l'étai)
  for (let y = 70; y < H; y += 120) { x.fillStyle = '#b8c0c6'; x.fillRect(0, y, 30, 12); }
  x.fillStyle = '#5a636a'; x.fillRect(W - 8, 0, 8, H);
  // bande de bordure, couleur d'équipe ; numéro de voile près du point d'écoute
  x.fillStyle = pur ? PURPAN : col; x.fillRect(0, H - 70, W, 56);
  x.fillStyle = '#fff'; x.textAlign = 'center'; x.font = '800 46px "Barlow Condensed", sans-serif';
  if (pur) { x.save(); x.translate(W * 0.5, H - 26); x.scale(1.4, 1); x.fillText('LES CIRÉS DE PURPAN', 0, 0); x.restore(); }
  x.fillStyle = 'rgba(30,40,50,.55)'; x.font = '800 90px "Barlow Condensed", sans-serif'; x.fillText(id, W * 0.75, H * 0.88);
  return tex(c);
}

/** Spi asymétrique : nylon léger, laizes horizontales au centre et rayonnantes aux trois coins. */
function spiTex(col: string, pur: boolean): T.CanvasTexture {
  const W = 1024, H = 1024, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d')!;
  const base = pur ? PURPAN : col, alt = pur ? '#ffffff' : '#ffffff', dark = '#1b2328';
  x.fillStyle = base; x.fillRect(0, 0, W, H);
  if (!pur) {
    // motif : vague blanche et liseré sombre en travers de la voile
    x.fillStyle = alt; x.beginPath(); x.moveTo(0, H * 0.95); x.bezierCurveTo(W * 0.35, H * 0.55, W * 0.7, H * 0.45, W, H * 0.12); x.lineTo(W, H * 0.3); x.bezierCurveTo(W * 0.7, H * 0.6, W * 0.4, H * 0.75, 0, H); x.fill();
    x.fillStyle = dark; x.beginPath(); x.moveTo(0, H * 0.82); x.bezierCurveTo(W * 0.35, H * 0.5, W * 0.65, H * 0.38, W, H * 0.04); x.lineTo(W, H * 0.1); x.bezierCurveTo(W * 0.65, H * 0.45, W * 0.38, H * 0.58, 0, H * 0.88); x.fill();
  } else {
    drawPurpanLogo(x, W * 0.52, H * 0.52, 470, '#ffffff', PURPAN);
  }
  // laizes : rayonnantes depuis la tête, l'amure et l'écoute, horizontales au milieu
  const radial = (cx: number, cy: number, n: number, a0: number, a1: number, r: number) => {
    for (let i = 1; i < n; i++) { const a = a0 + (a1 - a0) * i / n; seam(x, [[cx, cy], [cx + Math.cos(a) * r, cy + Math.sin(a) * r]], 'rgba(0,0,0,.18)', 1.5); }
  };
  radial(0, 0, 7, 0.1, 1.45, H * 0.38); radial(0, H, 5, -1.4, -0.1, H * 0.3); radial(W, H, 5, Math.PI + 0.1, Math.PI * 1.5 - 0.1, H * 0.3);
  for (let k = 0; k < 6; k++) { const y = H * (0.36 + k * 0.08); seam(x, [[0, y], [W, y - 30]], 'rgba(0,0,0,.16)', 1.5); }
  // reflets de nylon et renforts de coins
  const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, 'rgba(255,255,255,.12)'); g.addColorStop(0.5, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,.08)');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  patch(x, 0, H, 150, -Math.PI / 2, 0, 3, 'rgba(255,255,255,.35)'); patch(x, W, H, 150, Math.PI, Math.PI * 1.5, 3, 'rgba(255,255,255,.35)'); patch(x, 0, 0, 160, 0, Math.PI / 2, 3, 'rgba(255,255,255,.35)');
  x.fillStyle = 'rgba(0,0,0,.3)'; x.fillRect(0, 0, 10, H); x.fillRect(W - 8, 0, 8, H); x.fillRect(0, H - 10, W, 10);
  return tex(c);
}
