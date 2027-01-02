import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

// Files that stand in more than one place, and the colors no app may write out as numbers. Only in this repository.
const repo = new URL('../..', import.meta.url).pathname, read = (f) => readFileSync(repo + f, 'utf8');
const here = existsSync(repo + 'laser/web/index.html') ? {} : { skip: 'the package on its own' };

test('Laser has the same colors.js and first-paint.js', here, () => {
  for (const f of ['colors.js', 'first-paint.js']) assert.equal(read('laser/web/vendor/openprinthq-ui/' + f), read('ui/src/lib/' + f), `copy ui/src/lib/${f} to laser/web/vendor/openprinthq-ui/`);
});

test('the hub and the farm paint with the same few lines first', here, () => {
  const flat = (s) => s.split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
  for (const f of ['frontend/src/app.html', 'farm/web/src/app.html']) assert.ok(flat(read(f)).includes(flat(read('ui/src/lib/first-paint.js'))), f);
});

test('no page or accent color is written out as a number in the hub, the farm, Laser or a component', here, () => {
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'frontend/src', 'farm/web/src', 'laser/web', 'ui/src'], { cwd: repo, encoding: 'utf8' }).split('\n')
    .filter((f) => /\.(svelte|css|js|html)$/.test(f) && !/vendor\/|ui\/src\/lib\/colors\.js$/.test(f));
  const copy = /#(8fd3ff|bfe6ff|d4efff|172028|273642|3f566a|26343f)\b|rgba?\((143, ?211, ?255|12, ?20, ?26|20, ?30, ?38|38, ?52, ?63)\b/gi;
  const allowed = { 'farm/web/src/app.html': ['#172028'] };      // the browser bar's start value, which setColors updates
  for (const f of files) assert.deepEqual([...read(f).matchAll(copy)].map((m) => m[0]), allowed[f] || [], f);
});
