// Draws the demo's two laser files, seed/laser/demo-phone-stand.svg and demo-coasters.lac, with the laser app's own
// code. Everything in them is made here. (cd laser && npm ci --ignore-scripts); node demo/tools/make-laser.mjs
// SPDX-License-Identifier: AGPL-3.0-or-later
import { mkdirSync, writeFileSync } from 'node:fs';
import { loadTemplate } from '../../laser/test/setup.js';
import { convert, readFile } from '../../laser/src/lib/registry.js';

const out = new URL('../seed/laser/', import.meta.url), CUT = 'fill="none" stroke="#ff0000"', SCORE = 'fill="none" stroke="#0000ff"', ENGRAVE = 'fill="#000000"';
mkdirSync(out, { recursive: true });
writeFileSync(new URL('demo-phone-stand.svg', out), `<svg xmlns="http://www.w3.org/2000/svg" width="180mm" height="120mm" viewBox="0 0 180 120">
  <!-- Made for the OpenPrintHQ demo. 3 mm plywood: red is cut, blue is scored, black is engraved. -->
  <path d="M10 10 H90 A6 6 0 0 1 96 16 V104 A6 6 0 0 1 90 110 H10 A6 6 0 0 1 4 104 V16 A6 6 0 0 1 10 10 Z" ${CUT}/>
  <rect x="25" y="88" width="50" height="3.1" ${CUT}/>
  <rect x="42" y="96" width="16" height="7" rx="3.5" ${CUT}/>
  <path d="M106 10 H168 A6 6 0 0 1 174 16 V58 H100 V16 A6 6 0 0 1 106 10 Z" ${CUT}/>
  <rect x="112" y="40" width="50" height="3.1" ${CUT}/>
  <path d="M100 70 H174 V84 H162 V90 H112 V84 H100 Z" ${CUT}/>
  <rect x="12" y="18" width="76" height="62" rx="4" ${SCORE}/>
  <circle cx="137" cy="26" r="9" ${SCORE}/>
  <path d="M50 28 L62 35 V49 L50 56 L38 49 V35 Z" ${ENGRAVE}/>
  <path d="M34 64 H66 V67 H34 Z" ${ENGRAVE}/>
  <path d="M40 70 H60 V72 H40 Z" ${ENGRAVE}/>
</svg>
`);
const coaster = ([cx, cy, n]) => {
  const at = (r, t) => `${(cx + r * Math.cos(t)).toFixed(2)} ${(cy + r * Math.sin(t)).toFixed(2)}`, w = (Math.PI / n) * 0.7;
  return [`<circle cx="${cx}" cy="${cy}" r="45" ${CUT}/><circle cx="${cx}" cy="${cy}" r="41" ${SCORE}/><circle cx="${cx}" cy="${cy}" r="5" ${ENGRAVE}/>`,
    ...Array.from({ length: n }, (_, i) => (i * 2 * Math.PI) / n).map((a) => `<path d="M${at(10, a)} Q${at(24, a - w)} ${at(35, a)} Q${at(24, a + w)} ${at(10, a)} Z" ${ENGRAVE}/>`)].join('');
};
const drawing = `<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="210mm" viewBox="0 0 210 210">${[[55, 55, 6], [155, 55, 8], [55, 155, 5], [155, 155, 12]].map(coaster).join('')}</svg>`;
const [lac] = await convert(await readFile(new TextEncoder().encode(drawing), 'demo-coasters.svg'), 'lac-r1', loadTemplate);
writeFileSync(new URL('demo-coasters.lac', out), lac.bytes);
