import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { wcagContrast, oklch } from 'culori';
import { ACCENTS, TINTS, DEFAULT_ACCENT, DEFAULT_TINT, toColor, colorOverrides, colorNotes, setColors, keepColors, keptColors } from '../src/lib/colors.js';

const root = new URL('..', import.meta.url).pathname;
const tokens = JSON.parse(readFileSync(root + 'dist/tokens.json', 'utf8'));
const source = readFileSync(root + 'src/lib/colors.js', 'utf8');

// Contrast is measured with culori, so a mistake in our own math cannot pass its own test.
const parse = (v) => (v[0] === '#' ? [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)) : v.match(/[\d.]+/g).map(Number));
const over = (top, under) => { const a = top[3] ?? 1; return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a)); };
const css = (c) => ({ mode: 'rgb', r: c[0] / 255, g: c[1] / 255, b: c[2] / 255 });
const ratio = (a, b) => wcagContrast(css(a), css(b));
const STOPS = ['page', 'page-mid', 'page-top'];
/** Every value a page sees with this choice. */
const theme = (choice) => { const v = { ...tokens }; for (const [k, x] of Object.entries(colorOverrides(choice).values)) v[k.replace('--ah-', '')] = x; return v; };

function reads(choice) {
  const t = theme(choice), c = (n) => parse(t[n]), say = JSON.stringify(choice);
  const at = (min, top, ground, what) => { const r = ratio(over(top, ground), ground); assert.ok(r >= min, `${say} ${what}: ${r.toFixed(3)}`); };
  for (const s of STOPS) {
    const card = over(c('glass'), c(s));
    for (const n of ['text', 'text-2', 'text-3', 'group-label', 'link']) at(4.5, c(n), card, `${n} on glass over ${s}`);
    at(3, c('text-3-large'), card, `text-3-large over ${s}`);
    at(3, c('accent'), card, `accent over ${s}`);
    if (t['accent-text']) at(4.5, c('accent-text'), card, `accent-text over ${s}`);
    for (const k of ['ok', 'warn', 'bad', 'live']) { const bg = over(c(`chip-${k}-bg`), over(c('chip-underlay'), card)); at(4.5, c(`chip-${k}-text`), bg, `chip ${k} over ${s}`); }
  }
  for (const n of ['text', 'text-2', 'link']) { at(4.5, c(n), c('solid-panel'), `${n} on the solid panel`); at(4.5, c(n), over(c('table-head'), c('page-top')), `${n} on a table's head`); }
  at(4.5, c('on-accent'), parse(t['accent-fill'] || t.accent), 'text on a button');
}

test('the theme values the math starts from are the tokens', () => {
  const line = (name) => source.split('\n').find((l) => l.startsWith(`const ${name} =`) || l.includes(`${name} = `));
  for (const n of [...STOPS, 'solid-panel', 'table-head', 'field', 'panel']) assert.ok(source.includes(`${n.includes('-') ? `'${n}'` : n}: '${tokens[n]}'`), n);
  const nums = (v) => (v[0] === '#' ? parse(v) : v.match(/[\d.]+/g).map(Number)).join(', ');
  for (const [name, token] of [['GLASS', 'glass'], ['UNDERLAY', 'chip-underlay'], ['TEXT_2', 'text-2'], ['LINK', 'link']]) assert.ok(line(name).includes(`${name} = [${nums(tokens[token])}]`), name);
  assert.equal(DEFAULT_ACCENT, tokens.accent); assert.equal(DEFAULT_TINT, tokens['page-top']);
});

test('nothing chosen gives no overrides, and neither do the default colors themselves', () => {
  for (const c of [undefined, {}, { accent: '', tint: '' }, { accent: DEFAULT_ACCENT, tint: DEFAULT_TINT }, { accent: ACCENTS[0].value, tint: TINTS[0].value }]) {
    assert.deepEqual(colorOverrides(c), { values: {}, adjusted: { marks: false, fill: false, tint: false } });
  }
});

test('every preset, alone and with every other, keeps the contrast rules', () => {
  assert.equal(ACCENTS.length, 8); assert.equal(TINTS.length, 8);
  for (const a of ACCENTS) for (const t of TINTS) reads({ accent: a.value, tint: t.value });
});

test('white, black, pure colors and a wide spread of others keep the contrast rules', () => {
  const pure = ['#ffffff', '#000000', '#ffff00', '#ff0000', '#00ff00', '#0000ff', '#00ffff', '#ff00ff', '#808080', '#010101', '#fefefe'];
  for (const a of ['', ...pure]) for (const t of ['', ...pure]) reads({ accent: a, tint: t });
  const steps = [0, 51, 102, 153, 204, 255], hex = (...c) => '#' + c.map((x) => x.toString(16).padStart(2, '0')).join('');
  const many = steps.flatMap((r) => steps.flatMap((g) => steps.map((b) => hex(r, g, b))));
  many.forEach((c, i) => { reads({ accent: c }); reads({ tint: c }); reads({ accent: c, tint: many[(i * 37 + 11) % many.length] }); });
});

test('a tint keeps the lightness and the opacity of what it colors, and stays dark', () => {
  for (const tint of ['#ffff00', '#00ffff', '#ff0000', '#0000ff', '#ffffff', '#000000', '#2f8f4a']) {
    const { values } = colorOverrides({ tint });
    assert.deepEqual(Object.keys(values).sort(), ['field', 'page', 'page-mid', 'page-top', 'panel', 'solid-panel', 'table-head'].map((n) => '--ah-' + n));
    for (const [k, v] of Object.entries(values)) {
      const was = parse(tokens[k.replace('--ah-', '')]), now = parse(v), L = (c) => oklch(css(c)), a = L(was), b = L(now);
      assert.equal(now[3], was[3], `${k} opacity`);
      assert.ok(Math.abs(a.l - b.l) < 0.012, `${tint} ${k} lightness ${a.l.toFixed(3)} to ${b.l.toFixed(3)}`);
      assert.ok(b.c <= a.c * 1.5 + 0.006, `${tint} ${k} chroma ${b.c.toFixed(3)}`);
    }
  }
});

test('an accent changes its own values only, never success, attention or failure', () => {
  const { values } = colorOverrides({ accent: '#7c3aed' });
  assert.deepEqual(Object.keys(values).sort(), ['accent', 'accent-fill', 'accent-text', 'chip-live-bg', 'chip-live-line', 'chip-live-text', 'link', 'on-accent'].map((n) => '--ah-' + n));
  assert.match(values['--ah-chip-live-bg'], /,0\.16\)$/); assert.match(values['--ah-chip-live-line'], /,0\.55\)$/);
});

test('a button keeps the color that was picked, with the text that reads better on it', () => {
  for (const [accent, on] of [['#102a6b', '#ffffff'], ['#7c3aed', '#ffffff'], ['#f2c744', '#0c1319'], ['#ffff00', '#0c1319'], ['#ffffff', '#0c1319'], ['#000000', '#ffffff']]) {
    const { values } = colorOverrides({ accent });
    assert.equal(values['--ah-accent-fill'], accent); assert.equal(values['--ah-on-accent'], on);
  }
});

test('the person is told what was adjusted, and only then', () => {
  assert.deepEqual(colorOverrides({ accent: '#f2c744' }).adjusted, { marks: false, fill: false, tint: false });
  assert.equal(colorOverrides({ accent: '#102a6b' }).adjusted.marks, true);
  assert.equal(colorOverrides({ tint: '#00ff00' }).adjusted.tint, true);
  assert.deepEqual(colorNotes(colorOverrides({ accent: '#f2c744' }).adjusted), { accent: '', tint: '' });
  const told = colorNotes({ marks: true, fill: true, tint: true });
  assert.match(told.accent, /adjusted a little.*lighter version/); assert.match(told.tint, /a little darker/);
});

test('what is not a color is rejected', () => {
  for (const bad of ['red', '#fff', '#12345', '#1234567', '#12345g', 'rgb(1,2,3)', '#8fd3ff;}', ' #8fd3ff', '#8fd3ff\n', 'var(--x)', 5, null, {}, ['#8fd3ff']]) {
    assert.equal(toColor(bad), ''); assert.throws(() => colorOverrides({ accent: bad }), TypeError); assert.throws(() => colorOverrides({ tint: bad }), TypeError);
  }
  assert.equal(toColor('#8FD3FF'), '#8fd3ff');
});

const page = () => { const set = new Map(); return { set, style: { getPropertyValue: (n) => set.get(n) || '', setProperty: (n, v) => set.set(n, v), removeProperty: (n) => set.delete(n) } }; };

test('setColors sets them on an element, changes them and clears them without a trace', () => {
  const el = page();
  setColors(el, { accent: '#7c3aed', tint: '#2347c4' }); assert.equal(el.set.size, 15);
  setColors(el, { accent: '#7c3aed' }); assert.equal(el.set.size, 8);
  setColors(el, { accent: 'url(x)', tint: '}' }); assert.equal(el.set.size, 0);
  setColors(el); assert.equal(el.set.size, 0);
});

test('the kept values pass the first paint\'s own check, and nothing else does', () => {
  const kept = new Map(); globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) };
  const paint = () => { const el = page(); new Function('document', readFileSync(root + 'src/lib/first-paint.js', 'utf8'))({ documentElement: el }); return Object.fromEntries(el.set); };
  const choice = { accent: '#7c3aed', tint: '#2347c4' };
  keepColors(choice); assert.deepEqual(paint(), colorOverrides(choice).values); assert.deepEqual(keptColors(), choice);
  keepColors({}); assert.equal(kept.size, 0); assert.deepEqual(paint(), {}); assert.deepEqual(keptColors(), { accent: '', tint: '' });
  kept.set('ophq.colors', JSON.stringify({ accent: 'x', values: { '--ah-page': 'url(//x.example)', 'background': '#ffffff', '--ah-link': '#fff;}', '--ah-accent': '#7c3aed' } }));
  assert.deepEqual(paint(), { '--ah-accent': '#7c3aed' }); assert.deepEqual(keptColors(), { accent: '', tint: '' });
  kept.set('ophq.colors', '{'); assert.deepEqual(paint(), {});
  delete globalThis.localStorage;
});
