// Reads the print settings a maker's data sheet (PDF) names. Sheets are written for people, in words that differ from
// maker to maker, so only lines that plainly say what they are count, and the person is asked to compare.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { ImportError, fromRanges, kindIn } from './filamentImport.js';

const MAX_PAGES = 12;

export async function readSheet(name, bytes) {
  // The build that also runs in browsers a few years old.
  const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs');
  if (typeof window !== 'undefined') pdf.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')).default;
  const task = pdf.getDocument({ data: bytes, isEvalSupported: false, disableFontFace: true });
  let doc;
  try { doc = await task.promise; }
  catch { throw new ImportError(`${name} is a PDF the hub can't open.`); }
  const lines = [];
  for (let i = 1; i <= Math.min(doc.numPages, MAX_PAGES); i += 1) {
    const { items } = await (await doc.getPage(i)).getTextContent();
    lines.push(...rows(items));
  }
  await task.destroy();
  if (!lines.join('').trim()) throw new ImportError(`${name} is a scan without text in it, so nothing can be read from it.`);
  return { profiles: [fromSheet(lines, name)], notes: [] };
}

// Pieces of text on one height are one row of the sheet's table.
export function rows(items) {
  const at = new Map();
  for (const it of items) {
    if (!it.str?.trim()) continue;
    const y = Math.round(it.transform[5]);
    const key = [...at.keys()].find((k) => Math.abs(k - y) <= 3) ?? y;
    if (!at.has(key)) at.set(key, []);
    at.get(key).push([it.transform[4], it.str]);
  }
  return [...at.entries()].sort((a, b) => b[0] - a[0]).map(([, p]) => p.sort((a, b) => a[0] - b[0]).map((x) => x[1]).join(' ').replace(/\s+/g, ' ').trim());
}

const NUM = '(\\d{1,3}(?:[.,]\\d+)?)';
const RANGE = new RegExp(`${NUM}\\s*(?:°\\s*C|℃|ºC|C)?\\s*(?:-|–|—|~|to|±)\\s*${NUM}`);

/** The numbers after a line's own words: [low, high], [one] or []. */
function numbers(line, words, min, max) {
  const rest = line.slice(line.search(words)).replace(words, ' ').replace(/\([^)]*(?:°F|℉)[^)]*\)/g, ' ').replace(/\d+(?:\s*[-–]\s*\d+)?\s*(?:°\s*F|℉)/g, ' ');
  const plus = new RegExp(`${NUM}\\s*±\\s*${NUM}`).exec(rest);
  const n = (s) => Number(String(s).replace(',', '.'));
  const ok = (v) => v >= min && v <= max;
  if (plus && ok(n(plus[1]))) return [n(plus[1]) - n(plus[2]), n(plus[1]) + n(plus[2])];
  const r = RANGE.exec(rest);
  if (r && ok(n(r[1])) && ok(n(r[2]))) return [n(r[1]), n(r[2])];
  for (const m of rest.matchAll(new RegExp(NUM, 'g'))) if (ok(n(m[1]))) return [n(m[1])];
  return [];
}

const WANT = [
  ['nozzle', /(?:nozzle|print(?:ing)?|extru(?:der|sion)|hot\s?end)\s*(?:head\s*)?temp(?:erature|\.)?/i, 150, 450],
  ['bed', /(?:(?:heated\s*|build\s*|print(?:ing)?\s*)?(?:bed|build\s*plate|base\s*plate|platform|build\s*surface))\s*(?:temp(?:erature|\.)?)?/i, 20, 160],
  ['chamber', /(?:chamber|enclosure)\s*temp(?:erature|\.)?/i, 25, 120],
  ['volumetric', /(?:max(?:imum|\.)?\s*)?volumetric\s*(?:flow(?:\s*rate)?|speed|rate)/i, 0.5, 80],
  ['flow', /(?:extrusion\s*multiplier|flow\s*ratio)/i, 0.7, 1.3]
];

/** One filament from the rows of a sheet. */
export function fromSheet(lines, from) {
  const got = {};
  for (const [what, words, min, max] of WANT) {
    for (let i = 0; i < lines.length; i += 1) {
      if (!words.test(lines[i])) continue;
      if (what === 'bed' && /nozzle|adhes/i.test(lines[i]) && !/bed temp/i.test(lines[i])) continue;
      if (what === 'nozzle' && /dry|bed|chamber|anneal/i.test(lines[i].slice(0, lines[i].search(words) + 1))) continue;
      let v = numbers(lines[i], words, min, max);
      // The value of a row can sit on the row below its label.
      if (!v.length && lines[i + 1] && !WANT.some(([, w]) => w.test(lines[i + 1]))) v = numbers(' ' + lines[i + 1], / /, min, max);
      if (v.length) { got[what] = v; break; }
    }
  }
  // Test methods stand in the same row (ISO 1183, 23 °C), so only a number that can be a density counts.
  const density = lines.filter((l) => /density/i.test(l)).flatMap((l) => l.match(/(?<![\d.])[0-9]\.\d{1,3}(?![\d.])/g) || []).map(Number).filter((v) => v >= 0.7 && v <= 9).at(-1);
  const dry = lines.find((l) => /dry/i.test(l) && /°|℃|ºC/.test(l));
  const dt = dry && /(\d{2,3})\s*(?:[-–~]\s*\d{2,3}\s*)?(?:°|℃|º)/.exec(dry), dh = dry && /(\d{1,2})(?:\s*[-–~]\s*\d{1,2})?\s*(?:h\b|hrs?\b|hours?)/i.exec(dry);
  if (!got.nozzle) throw new ImportError(`${from}: no nozzle temperature was found in its text. Type the numbers in by hand.`);
  const title = lines.slice(0, 12).find((l) => kindIn(l) && l.length < 60 && l.split(' ').length <= 6 && /^[A-Z0-9™]/.test(l) && !/[.,;:—–-]$/.test(l)) || '';
  const name = title.replace(/technical\s*data\s*sheet|\bTDS\b|\bdata\s*sheet\b|\bV\d+(\.\d+)*\b|[™®©]/gi, '').replace(/\s+/g, ' ').trim();
  const p = fromRanges({ name: name || from.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' '), type: kindIn(name) || kindIn(from.replace(/[_-]+/g, ' ')) || kindIn(lines.slice(0, 12).find((l) => kindIn(l)) || ''), nozzle: got.nozzle, bed: got.bed || [], chamber: got.chamber?.[0],
    density, dry: dt?.[1], dryHours: dh?.[1], notes: ['Read from a data sheet: compare the numbers with it before you save.'] }, from);
  if (got.volumetric) p.settings.filament_max_volumetric_speed = String(got.volumetric.at(-1));
  if (got.flow) p.settings.filament_flow_ratio = String(got.flow[0]);
  return p;
}
