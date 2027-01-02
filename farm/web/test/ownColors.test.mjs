import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { normalizeConfig, DEFAULT_CONFIG } from '../src/lib/theme.js';

test('a saved look from before colors loads, with the theme\'s own colors', () => {
  const old = normalizeConfig({ mode: 'custom', transparency: 'off', textScale: 1.2, colors: { primary: '#ff0000' }, a11y: { focus: true } });
  assert.equal(old.accent, ''); assert.equal(old.tint, ''); assert.equal(old.transparency, 'off'); assert.equal(old.textScale, 1.2); assert.equal(old.a11y.focus, true);
  assert.equal(DEFAULT_CONFIG.accent, ''); assert.equal(DEFAULT_CONFIG.tint, '');
});

test('own colors are kept, and what is not a color is not', () => {
  assert.equal(normalizeConfig({ accent: '#7C3AED' }).accent, '#7c3aed');
  for (const bad of ['red', '#fff', 'url(x)', '#7c3aed;}', 5, null]) assert.equal(normalizeConfig({ accent: bad, tint: bad }).accent, '');
});

test('the farm\'s server checks them as well', async () => {
  const src = await readFile(new URL('../../control-plane/src/server.js', import.meta.url), 'utf8');
  const at = src.indexOf("app.put('/api/appearance'"), put = src.slice(at, src.indexOf('await setAppearance(', at));
  assert.match(put, /for \(const k of \['accent', 'tint'\]\)[\s\S]*!validColor\(config\[k\]\)\) return reply\.code\(400\)/);
  const validColor = new Function(`${src.match(/const validColor = .*/)[0]} return validColor;`)();
  for (const ok of ['', '#7c3aed', '#7C3AED']) assert.ok(validColor(ok), ok);
  for (const bad of ['red', '#fff', '#7c3aed;}', '#7c3aed\n', 5, null, ['#7c3aed']]) assert.ok(!validColor(bad), String(bad));
});
