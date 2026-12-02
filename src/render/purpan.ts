// Livrée « Les Cirés de Purpan » : bleu marine du club, logo dessiné (barre à roue, voilier dans le hublot, vagues).
/** Couleur réservée : choisir cette couleur donne la livrée complète du club (coque, voiles, cirés). */
export const PURPAN = '#174365';
export const PURPAN_NAME = 'Les Cirés de Purpan';
export const isPurpan = (col: string) => col.toLowerCase() === PURPAN;

/**
 * Dessine le logo centré en (cx, cy), diamètre `d` de la roue (poignées comprises).
 * ink : couleur du trait ; bg : couleur du fond du hublot ; text : ajoute « LES CIRÉS DE PURPAN » au-dessus.
 */
export function drawPurpanLogo(x: CanvasRenderingContext2D, cx: number, cy: number, d: number, ink = PURPAN, bg = '#ffffff', text = true): void {
  const R = d * 0.5, ring = R * 0.62;
  x.save();
  x.lineCap = 'round'; x.lineJoin = 'round';
  // poignées et rayons de la barre à roue (8)
  for (let k = 0; k < 8; k++) {
    const a = k * Math.PI / 4 + Math.PI / 8, ca = Math.cos(a), sa = Math.sin(a);
    x.strokeStyle = ink; x.lineWidth = R * 0.05;
    x.beginPath(); x.moveTo(cx + ca * ring, cy + sa * ring); x.lineTo(cx + ca * R * 0.78, cy + sa * R * 0.78); x.stroke();
    // poignée tournée : bulbe, collet, bout rond
    x.save(); x.translate(cx + ca * R * 0.87, cy + sa * R * 0.87); x.rotate(a);
    x.fillStyle = bg; x.strokeStyle = ink; x.lineWidth = R * 0.022;
    x.beginPath(); x.ellipse(0, 0, R * 0.09, R * 0.045, 0, 0, Math.PI * 2); x.fill(); x.stroke();
    x.beginPath(); x.arc(R * 0.12, 0, R * 0.03, 0, Math.PI * 2); x.fill(); x.stroke();
    x.beginPath(); x.moveTo(-R * 0.09, -R * 0.03); x.lineTo(-R * 0.09, R * 0.03); x.stroke();
    x.restore();
  }
  // jante : double cercle
  x.fillStyle = bg; x.beginPath(); x.arc(cx, cy, ring + R * 0.07, 0, Math.PI * 2); x.fill();
  x.strokeStyle = ink; x.lineWidth = R * 0.035;
  x.beginPath(); x.arc(cx, cy, ring + R * 0.07, 0, Math.PI * 2); x.stroke();
  x.beginPath(); x.arc(cx, cy, ring - R * 0.02, 0, Math.PI * 2); x.stroke();
  // petits boulons sur la jante
  x.fillStyle = ink;
  for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4 + Math.PI / 8; x.beginPath(); x.arc(cx + Math.cos(a) * (ring + R * 0.025), cy + Math.sin(a) * (ring + R * 0.025), R * 0.012, 0, Math.PI * 2); x.fill(); }
  // hublot : mer, voilier gîté
  x.save(); x.beginPath(); x.arc(cx, cy, ring - R * 0.04, 0, Math.PI * 2); x.clip();
  x.fillStyle = bg; x.fillRect(cx - ring, cy - ring, ring * 2, ring * 2);
  // vagues : bandes marine ondulées en bas
  x.fillStyle = ink;
  for (let k = 0; k < 3; k++) {
    const y0 = cy + ring * (0.22 + k * 0.22);
    x.beginPath(); x.moveTo(cx - ring, y0 + ring * 0.1);
    x.bezierCurveTo(cx - ring * 0.4, y0 - ring * 0.08, cx + ring * 0.2, y0 + ring * 0.18, cx + ring, y0 - ring * 0.05);
    x.lineTo(cx + ring, y0 + ring * 0.09); x.bezierCurveTo(cx + ring * 0.2, y0 + ring * 0.3, cx - ring * 0.4, y0 + ring * 0.05, cx - ring, y0 + ring * 0.22);
    x.closePath(); x.fill();
  }
  // coque
  x.beginPath(); x.moveTo(cx - ring * 0.55, cy + ring * 0.12); x.quadraticCurveTo(cx, cy + ring * 0.32, cx + ring * 0.5, cy + ring * 0.05);
  x.lineTo(cx + ring * 0.42, cy + ring * 0.2); x.quadraticCurveTo(cx - ring * 0.1, cy + ring * 0.36, cx - ring * 0.5, cy + ring * 0.2); x.closePath(); x.fill();
  // grand-voile et foc, gîtés, bord marine
  x.lineWidth = R * 0.025; x.strokeStyle = ink; x.fillStyle = bg;
  const mx = cx - ring * 0.02, my = cy + ring * 0.14;
  x.beginPath(); x.moveTo(mx, my - ring * 0.04); x.lineTo(mx + ring * 0.2, cy - ring * 0.92); x.quadraticCurveTo(mx + ring * 0.42, cy - ring * 0.4, mx + ring * 0.47, my - ring * 0.08); x.closePath(); x.fill(); x.stroke();
  x.beginPath(); x.moveTo(mx - ring * 0.08, my - ring * 0.05); x.lineTo(mx + ring * 0.15, cy - ring * 0.82); x.lineTo(mx - ring * 0.45, my - ring * 0.02); x.closePath(); x.fill(); x.stroke();
  // lattes
  x.lineWidth = R * 0.012;
  for (let k = 1; k < 4; k++) { const t = k / 4; x.beginPath(); x.moveTo(mx + ring * (0.2 - 0.2 * t) + ring * 0.02, cy - ring * 0.92 + (my - cy + ring * 0.92) * t); x.lineTo(mx + ring * (0.2 + 0.27 * t), cy - ring * 0.92 + (my - cy + ring * 0.92) * t - ring * 0.03); x.stroke(); }
  x.restore();
  if (text) {
    x.fillStyle = ink; x.textAlign = 'center'; x.textBaseline = 'alphabetic';
    x.font = `700 ${Math.round(d * 0.17)}px "Barlow Condensed", sans-serif`;
    x.fillText('LES CIRÉS DE PURPAN', cx, cy - R * 1.08, d * 1.5);
  }
  x.restore();
}
