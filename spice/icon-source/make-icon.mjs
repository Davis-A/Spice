// Generates the launcher icon as SVG layers for an Android adaptive icon.
// Canvas: 108x108 (adaptive icon units). Keep important content inside the
// 66-unit safe circle centred at (54,54); everything may be cropped outside 72.
// Usage: node make-icon.mjs  -> writes *.svg next to this script.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = dirname(fileURLToPath(import.meta.url));
const C = {
  bg: '#008777', bgLight: '#00a192',
  kraft: '#d4a06a', kraftShade: '#b5804b', kraftDark: '#94643a', kraftLine: '#a87545',
  leaf: '#11a65c', leafLight: '#4cc47f', leafDark: '#0b7d44',
  bread: '#e6b46e', breadDark: '#c48a45',
  orange: '#f89f35', orangeDark: '#d97f1c',
  check: '#008777', white: '#ffffff',
};
const f = (n) => +n.toFixed(2);

// Serrated top edge of a paper bag, left->right between x0 and x1 at height y.
function serrated(x0, x1, y, teeth, depth) {
  const w = (x1 - x0) / teeth;
  const pts = [];
  for (let i = 0; i <= teeth; i++) {
    pts.push(`${f(x0 + i * w)},${f(y)}`);
    if (i < teeth) pts.push(`${f(x0 + (i + 0.5) * w)},${f(y + depth)}`);
  }
  return pts;
}

// Bag geometry (3/4 view: front face + right gusset).
const front = { x0: 33, x1: 66, top: 50, bottom: 84 };
const side = { x1: 77, topY: 47, botY: 81 };

const produce = `
  <!-- baguette, leaning left behind the bag -->
  <g transform="rotate(-24 44 46)">
    <rect x="38" y="22" width="11" height="40" rx="5.5" fill="${C.bread}"/>
    <rect x="39.5" y="27" width="3" height="30" rx="1.5" fill="${C.white}" opacity=".18"/>
    ${[29, 36, 43].map((y) => `<path d="M40.5 ${y} l6 -3" stroke="${C.breadDark}" stroke-width="1.6" stroke-linecap="round"/>`).join('')}
  </g>
  <!-- orange -->
  <circle cx="62" cy="45" r="8" fill="${C.orange}"/>
  <circle cx="59.5" cy="42.5" r="2.4" fill="${C.white}" opacity=".3"/>
  <path d="M62 37.4 q2.5 -3 5 -2.2 q-1.6 2.8 -5 2.2z" fill="${C.leafDark}"/>
  <!-- leafy greens -->
  <g>
    <path d="M52 52 C46 44 47 33 53 27 C56 34 57 43 54 52z" fill="${C.leafDark}"/>
    <path d="M54 52 C52 41 57 31 66 28 C65 37 61 46 57 52z" fill="${C.leaf}"/>
    <path d="M50 52 C43 47 40 39 41 32 C47 35 51 43 53 52z" fill="${C.leafLight}"/>
    <path d="M55.5 51 C56 43 59 36 63 31" stroke="${C.leafDark}" stroke-width=".9" fill="none" stroke-linecap="round"/>
  </g>`;

const frontTop = serrated(front.x0, front.x1, front.top, 8, 1.6);
const bag = `
  <!-- gusset (side panel) -->
  <path d="M${front.x1} ${front.top} L${side.x1} ${side.topY} L${side.x1} ${side.botY} L${front.x1} ${front.bottom}z" fill="${C.kraftShade}"/>
  <path d="M${front.x1} ${front.top} L${(front.x1 + side.x1) / 2} ${front.top + 6} L${(front.x1 + side.x1) / 2} ${front.bottom - 1.5}" stroke="${C.kraftDark}" stroke-width=".8" fill="none" opacity=".7"/>
  <!-- front face with serrated top -->
  <path d="M${frontTop.join(' L')} L${front.x1} ${front.bottom} L${front.x0} ${front.bottom}z" fill="${C.kraft}"/>
  <!-- folded rim band -->
  <rect x="${front.x0}" y="${front.top + 1.6}" width="${front.x1 - front.x0}" height="4.4" fill="${C.kraftShade}" opacity=".55"/>
  <!-- bottom fold line -->
  <path d="M${front.x0 + 1} ${front.bottom - 4} H${front.x1 - 1}" stroke="${C.kraftLine}" stroke-width=".7" opacity=".6"/>
  <!-- checklist badge -->
  <circle cx="${(front.x0 + front.x1) / 2}" cy="70" r="7.5" fill="${C.white}"/>
  <path d="M${(front.x0 + front.x1) / 2 - 3.6} 70.2 l2.5 2.6 l4.9 -5.2" stroke="${C.check}" stroke-width="2.1" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;

const shadow = `<ellipse cx="55" cy="85.5" rx="25" ry="2.6" fill="#000" opacity=".18"/>`;

const svg = (body, extra = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108" width="432" height="432"${extra}>${body}</svg>\n`;

const bgLayer = `
  <defs><radialGradient id="g" cx="50%" cy="38%" r="70%">
    <stop offset="0" stop-color="${C.bgLight}"/><stop offset="1" stop-color="${C.bg}"/>
  </radialGradient></defs>
  <rect width="108" height="108" fill="url(#g)"/>`;
const fgLayer = `<g transform="translate(54 55) scale(.84) translate(-55 -54)">${shadow}${produce}${bag}</g>`;

writeFileSync(join(out, 'ic_launcher_background.svg'), svg(bgLayer));
writeFileSync(join(out, 'ic_launcher_foreground.svg'), svg(fgLayer));
// Monochrome (themed icon) layer: one-colour silhouette. The launcher tints by alpha, so detail lines can't be
// "white"; instead the bag front has a round window cut out (even-odd) with the tick drawn inside it.
const bx = (front.x0 + front.x1) / 2, by = 70, br = 7.5;
const monoProduce = produce.replace(/fill="#[0-9a-f]{6}"/gi, 'fill="#000"').replace(/<path d="[^"]*" stroke="[^"]*"[^>]*\/>/gi, '');
const monoBag = `
  <path d="M${front.x1} ${front.top} L${side.x1} ${side.topY} L${side.x1} ${side.botY} L${front.x1} ${front.bottom}z" fill="#000"/>
  <path fill-rule="evenodd" fill="#000" d="M${frontTop.join(' L')} L${front.x1} ${front.bottom} L${front.x0} ${front.bottom}z M${bx - br} ${by} A${br} ${br} 0 1 0 ${bx + br} ${by} A${br} ${br} 0 1 0 ${bx - br} ${by}z"/>
  <path d="M${bx - 3.6} 70.2 l2.5 2.6 l4.9 -5.2" stroke="#000" stroke-width="2.1" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
const monoLayer = `<g transform="translate(54 55) scale(.84) translate(-55 -54)">${monoProduce}${monoBag}</g>`;
writeFileSync(join(out, 'ic_launcher_monochrome.svg'), svg(monoLayer));

// Preview: full bleed, circle mask, squircle mask, and small size.
const masked = (id, clip) => `<clipPath id="${id}">${clip}</clipPath><g clip-path="url(#${id})">${bgLayer.replace('id="g"', `id="g${id}"`).replace('url(#g)', `url(#g${id})`)}${fgLayer}</g>`;
const preview = `
  <rect x="-10" y="-10" width="470" height="140" fill="#eceff1"/>
  <g transform="translate(0 6)">${masked('full', '<rect width="108" height="108"/>')}</g>
  <g transform="translate(116 6)"><g transform="translate(-9 -9) scale(1.1667)">${masked('circ', '<circle cx="54" cy="54" r="36"/>')}</g></g>
  <g transform="translate(232 6)"><g transform="translate(-9 -9) scale(1.1667)">${masked('sq', '<rect x="18" y="18" width="72" height="72" rx="20"/>')}</g></g>
  <g transform="translate(348 30) scale(.5)"><g transform="translate(-9 -9) scale(1.1667)">${masked('sm', '<circle cx="54" cy="54" r="36"/>')}</g></g>`;
writeFileSync(join(out, 'preview.svg'),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-6 -164 460 460" width="1380" height="1380">${preview}</svg>\n`);
console.log('wrote icon SVGs to', out);
