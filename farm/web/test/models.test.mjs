// SPDX-License-Identifier: AGPL-3.0-or-later
// models.js imports $app/paths, so it is read as source here, not imported.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/lib/models.js', import.meta.url), 'utf8');

test('the H3C shows by its name, not its internal code N10', () => {
  assert.match(src, /\bN10: 'H3C'/);
  assert.match(src, /'BAMBU LAB H3C': 'H3C'/);
});

test('the printer page builds its filament slots from filamentSlots.js', () => {
  const panel = readFileSync(new URL('../src/lib/components/PrinterFilamentPanel.svelte', import.meta.url), 'utf8');
  assert.match(panel, /filamentUnits\(st\)/);
  assert.match(panel, /filamentExternals\(st\)/);
  assert.match(panel, /\{#each externals as e \(e\.trayId\)\}/);
});

test('nozzle labels read the flow from the 2nd character and the material from the digits', () => {
  assert.match(src, /import \{ parseNozzleCode \} from '\.\/filamentSlots\.js';/);
  assert.match(src, /const p = parseNozzleCode\(c\);/);
});

test('the printer page draws a rack printer from filamentRack', () => {
  const panel = readFileSync(new URL('../src/lib/components/PrinterFilamentPanel.svelte', import.meta.url), 'utf8');
  assert.match(panel, /filamentRack\(st\)/);
  assert.match(panel, /\{#each rackView\.positions as p \(p\.pos\)\}/);
});
