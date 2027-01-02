// A person's own colors: an accent and a background tint, as the --ah-* values to set over the theme's.
// Every app uses this file (Laser a copy of it, web/vendor/openprinthq-ui/colors.js), so all the color math is here.
// It has no imports, so it also runs without a build. See "A person's own colors" in the README.

// The theme's values the math starts from: the same as tokens/tokens.json (test/colors.test.mjs compares them).
const PAGE = { page: '#172028', 'page-mid': '#273642', 'page-top': '#3f566a' };
const TINTED = { ...PAGE, 'solid-panel': '#26343f', 'table-head': 'rgba(38,52,63,0.96)', field: 'rgba(20,30,38,0.5)', panel: 'rgba(12,20,26,0.24)' };
const GLASS = [255, 255, 255, 0.08], UNDERLAY = [12, 20, 26, 0.3], TEXT_2 = [236, 243, 248, 0.85], LINK = [191, 230, 255];
export const DEFAULT_ACCENT = '#8fd3ff', DEFAULT_TINT = '#3f566a';

// What Settings offers. An empty value is the theme's own look.
export const ACCENTS = [
  { name: 'Sky', value: '', shown: DEFAULT_ACCENT }, { name: 'Aqua', value: '#3fd0c9' }, { name: 'Royal blue', value: '#2b66f6' }, { name: 'Violet', value: '#7c3aed' },
  { name: 'Magenta', value: '#d946b8' }, { name: 'Pink', value: '#f9a8d4' }, { name: 'Gold', value: '#f2c744' }, { name: 'Silver', value: '#cfd8df' }
];
export const TINTS = [
  { name: 'Slate', value: '', shown: DEFAULT_TINT }, { name: 'Graphite', value: '#808080' }, { name: 'Navy', value: '#2347c4' }, { name: 'Teal', value: '#0e8f8a' },
  { name: 'Forest', value: '#2f8f4a' }, { name: 'Plum', value: '#8a3fc0' }, { name: 'Wine', value: '#b0304a' }, { name: 'Espresso', value: '#a8682f' }
];

const TEXT_MIN = 4.5;      // words (WCAG AA)
const MARK_MIN = 3;        // lines, bars, icons and the focus ring (WCAG 1.4.11)
const DARK = [12, 19, 25], LIGHT = [255, 255, 255];       // text on a fill in the accent
const MORE = 1.5;          // a tint has at most this much more saturation than the theme's own page
const FULL = 0.1;          // a picked color with this much chroma or more counts as a full one

const COLOR = /^#[0-9a-f]{6}$/i;
/** A saved or typed color as #rrggbb in lower case, or '' for anything that is not one. */
export const toColor = (v) => (typeof v === 'string' && COLOR.test(v) ? v.toLowerCase() : '');

// ---- sRGB, WCAG contrast and OKLCH (Björn Ottosson's OKLab, where equal lightness looks equally light in every hue)
const parse = (v) => (v[0] === '#' ? [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)) : v.match(/[\d.]+/g).map(Number));
const hex = (c) => '#' + c.slice(0, 3).map((x) => x.toString(16).padStart(2, '0')).join('');
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const linear = (x) => ((x /= 255) <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
const gamma = (x) => 255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
const luminance = (c) => 0.2126 * linear(c[0]) + 0.7152 * linear(c[1]) + 0.0722 * linear(c[2]);
const contrast = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const over = (top, under) => { const a = top[3] ?? 1; return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a)); };
function toLch(c) {
  const [r, g, b] = [linear(c[0]), linear(c[1]), linear(c[2])];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(A, B), Math.atan2(B, A)];
}
function unclipped(L, C, h) {
  const A = C * Math.cos(h), B = C * Math.sin(h);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}
/** The color at this lightness and hue, with as much of the chroma as a screen can show. */
function fromLch(L, C, h) {
  const fits = (c) => unclipped(L, c, h).every((x) => x >= -1e-4 && x <= 1.0001);
  let c = C;
  if (!fits(C)) { let low = 0, high = C; for (let i = 0; i < 18; i++) { c = (low + high) / 2; if (fits(c)) low = c; else high = c; } c = low; }
  return unclipped(L, c, h).map((x) => Math.round(gamma(Math.min(1, Math.max(0, x)))));
}
/** The nearest lightness, going down (-1), up (1) or either way (0), at which the color passes. */
function nearest([L, C, h], passes, way) {
  for (let d = 0; d <= 1; d += 0.001) {
    for (const s of way ? [way] : [-1, 1]) {
      const l = L + s * d;
      if (l >= 0 && l <= 1) { const c = fromLch(l, C, h); if (passes(c)) return c; }
    }
  }
  return way < 0 ? [0, 0, 0] : [255, 255, 255];
}

/**
 * The values to set over the theme's for a person's choice, each '' or #rrggbb:
 *   values    { '--ah-accent': '#...', ... }, empty when nothing is chosen
 *   adjusted  what had to move to stay readable: marks (words and lines are lighter than the picked accent), fill (the
 *             accent itself moved, because no text read well on it), tint (the page is a little darker)
 * Throws a TypeError for anything that is not a color.
 */
export function colorOverrides({ accent = '', tint = '' } = {}) {
  for (const v of [accent, tint]) if (v !== '' && !toColor(v)) throw new TypeError('a color is #rrggbb or empty');
  accent = toColor(accent); tint = toColor(tint);
  if (accent === DEFAULT_ACCENT) accent = '';
  if (tint === DEFAULT_TINT) tint = '';
  const values = {}, adjusted = { marks: false, fill: false, tint: false };
  const stops = Object.values(PAGE).map(parse);

  if (tint) {
    const [, chroma, hue] = toLch(parse(tint)), share = MORE * Math.min(1, chroma / FULL);
    for (const [name, was] of Object.entries(TINTED)) {
      const from = parse(was), [L, C] = toLch(from), lch = [L, C * share, hue];
      let c = fromLch(...lch);
      if (from.length === 3) {          // words stand on these: on glass over a page color, or on the solid panel itself
        const reads = (x) => { const g = name === 'solid-panel' ? x : over(GLASS, x); return contrast(over(TEXT_2, g), g) >= TEXT_MIN && contrast(LINK, g) >= TEXT_MIN; };
        if (!reads(c)) { c = nearest(lch, reads, -1); adjusted.tint = true; }
      }
      const at = Object.keys(PAGE).indexOf(name);
      if (at >= 0) stops[at] = c;
      values['--ah-' + name] = from.length === 3 ? hex(c) : rgba(c, from[3]);
    }
  }

  if (accent) {
    const picked = parse(accent), lch = toLch(picked), pale = (most) => [lch[0], Math.min(lch[1], most), lch[2]];
    const ground = stops.map((s) => over(GLASS, s)).sort((a, b) => luminance(b) - luminance(a))[0];      // the lightest one
    const on = (min, g) => (c) => luminance(c) > luminance(g) && contrast(c, g) >= min;
    // Buttons and other fills: the color as it was picked, with the text that reads better on it.
    const best = (c) => Math.max(contrast(DARK, c), contrast(LIGHT, c));
    const fill = best(picked) >= TEXT_MIN ? picked : nearest(lch, (c) => best(c) >= TEXT_MIN, 0);
    // Lines, bars, icons and words stand on the dark page, so a dark accent needs a lighter version of itself there.
    const mark = on(MARK_MIN, ground)(picked) ? picked : nearest(lch, on(MARK_MIN, ground), 1);
    const words = nearest(pale(0.06), on(TEXT_MIN, ground), 1);
    const live = over([...mark, 0.16], over(UNDERLAY, ground));
    adjusted.fill = hex(fill) !== accent; adjusted.marks = hex(mark) !== accent;
    Object.assign(values, {
      '--ah-accent': hex(mark), '--ah-accent-fill': hex(fill), '--ah-accent-text': hex(words),
      '--ah-on-accent': hex(contrast(DARK, fill) >= contrast(LIGHT, fill) ? DARK : LIGHT), '--ah-link': hex(words),
      '--ah-chip-live-bg': rgba(mark, 0.16), '--ah-chip-live-line': rgba(mark, 0.55), '--ah-chip-live-text': hex(nearest([Math.max(lch[0], 0.93), Math.min(lch[1], 0.04), lch[2]], on(TEXT_MIN, live), 1))
    });
  }
  return { values, adjusted };
}

/** What to tell the person about `adjusted`, under each of the two choices. */
export const colorNotes = (adjusted = {}) => ({
  accent: [adjusted.fill && 'This color was adjusted a little, so that the words on buttons stay readable.',
    adjusted.marks && 'Links, lines and icons use a lighter version of it, so that they stay readable.'].filter(Boolean).join(' '),
  tint: adjusted.tint ? 'This color was made a little darker, so that words on it stay readable.' : ''
});

// Every property a choice can set, so that clearing one leaves nothing behind.
const NAMES = [...Object.keys(TINTED), 'accent', 'accent-fill', 'accent-text', 'on-accent', 'link', 'chip-live-bg', 'chip-live-line', 'chip-live-text'].map((n) => '--ah-' + n);

/**
 * Set a person's colors on an element (<html>), or clear them when nothing is chosen. What is not a color counts as
 * nothing chosen. Returns what colorOverrides returns. Pages that draw with the accent themselves (a canvas, 3D) listen
 * for the window's "ophq-colors" event and draw again.
 */
export function setColors(el, { accent, tint } = {}) {
  const got = colorOverrides({ accent: toColor(accent), tint: toColor(tint) });
  let changed = false;
  for (const n of NAMES) {
    const v = got.values[n] || '';
    if (el.style.getPropertyValue(n) === v) continue;
    changed = true;
    if (v) el.style.setProperty(n, v); else el.style.removeProperty(n);
  }
  const bar = el.ownerDocument?.querySelector?.('meta[name="theme-color"]');       // the browser's own bar on a phone
  if (bar) { bar.dataset.was ??= bar.content; bar.content = got.values['--ah-page'] || bar.dataset.was; }
  if (changed && typeof window !== 'undefined') window.dispatchEvent(new Event('ophq-colors'));
  return got;
}

// ---- the next page's first paint. The hub, the farm and Laser share one address, so they share what is kept here.
const KEPT = 'ophq.colors';

/** Keep the choice and its finished values in this browser; first-paint.js sets them before the next page draws. */
export function keepColors({ accent, tint } = {}) {
  const choice = { accent: toColor(accent), tint: toColor(tint) }, { values } = colorOverrides(choice);
  try { if (Object.keys(values).length) localStorage.setItem(KEPT, JSON.stringify({ ...choice, values })); else localStorage.removeItem(KEPT); } catch { /* a private window */ }
}

const read = (s) => { try { const k = JSON.parse(s) || {}; return { accent: toColor(k.accent), tint: toColor(k.tint) }; } catch { return { accent: '', tint: '' }; } };
/** The choice this browser kept: { accent, tint }. */
export function keptColors() { try { return read(localStorage.getItem(KEPT)); } catch { return { accent: '', tint: '' }; } }

/** Call back with { accent, tint } when another open page of this browser changes them. Returns a stop function. */
export function onColors(tell) {
  const heard = (e) => { if (e.key === KEPT) tell(read(e.newValue)); };
  window.addEventListener('storage', heard);
  return () => window.removeEventListener('storage', heard);
}
