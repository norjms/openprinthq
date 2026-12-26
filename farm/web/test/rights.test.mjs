// What the pages hide from whom: node --test. The server's own rules are tested in the control-plane.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { allowed, marks, NEEDS, withoutPrinters } from '../src/lib/rights.js';

const member = (...rights) => ({ hasAccount: true, team: true, isOwner: false, rights });

test('a page offers what the person may do', () => {
  assert.deepEqual(allowed(member('watch')), { queue: false, control: false, spools: false, owner: false });
  assert.deepEqual(allowed(member('watch', 'queue')), { queue: true, control: false, spools: false, owner: false });
  assert.deepEqual(allowed(member('watch', 'queue', 'control')), { queue: true, control: true, spools: true, owner: false });
  assert.deepEqual(allowed(member('watch', 'inventory')), { queue: false, control: false, spools: true, owner: false });
  assert.deepEqual(marks(allowed(member('watch', 'queue'))), ['may-not-control', 'may-not-spools', 'may-not-owner']);
});

test('a person with no printers yet is told so, and nobody else', () => {
  const who = (over) => withoutPrinters({ ...member('watch'), printerAccess: [], ...over });
  assert.equal(who({}), true);
  for (const over of [{ printerAccess: [2] }, { printerAccess: 'all' }, { isOwner: true }, { team: false }, { printerAccess: undefined }]) assert.equal(who(over), false);
  assert.equal(withoutPrinters(null), false);
});

test('an owner, a farm of one and a farm that does not say hide nothing they can use', () => {
  const all = { queue: true, control: true, spools: true, owner: true };
  assert.deepEqual(allowed({ team: true, isOwner: true, rights: ['watch'] }), all);
  assert.deepEqual(allowed({ team: false, isOwner: false }), all);
  assert.deepEqual(allowed(null), all);
  assert.deepEqual(allowed({ team: true, isOwner: false }), { ...all, owner: false });
});

test('every mark in the pages is one the style sheet knows', () => {
  const css = readFileSync(new URL('../src/app.css', import.meta.url), 'utf8');
  for (const n of NEEDS) for (const a of ['needs', 'lacks']) assert.ok(css.includes(`html.may-not-${n} [data-${a}='${n}']`), `${a} ${n}`);
  const src = new URL('../src/', import.meta.url);
  let seen = 0;
  for (const f of readdirSync(src, { recursive: true }).filter((x) => x.endsWith('.svelte'))) {
    for (const [, n] of readFileSync(new URL(f, src), 'utf8').matchAll(/(?:data-(?:needs|lacks)|<Locked needs)="([^"]*)"/g)) { seen += 1; assert.ok(NEEDS.includes(n), `${f}: ${n}`); }
  }
  assert.ok(seen > 80, String(seen));
});

// Each button that asks the farm for one of these is marked, so a button added later without a mark shows up here.
test('the buttons that touch a printer are marked', () => {
  const read = (f) => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');
  const marked = (f, handler, need) => {
    const s = read(f), i = s.lastIndexOf(handler);
    assert.ok(i > 0, `${f}: ${handler}`);
    assert.match(s.slice(s.lastIndexOf('<button', i), i), new RegExp(`data-needs="${need}"`), `${f}: ${handler}`);
  };
  for (const h of ['onclick={emergencyStop}', 'onclick={toggleLight}', 'onclick={toggleConnection}', 'onclick={clearOrAsk}']) marked('routes/app/printers/[id]/+page.svelte', h, 'control');
  for (const h of ['startPrint(p)}', 'pausePrint(p)}', 'askStop(p)}', 'clearPlate(p, e)}']) marked('routes/app/printers/+page.svelte', h, 'control');
  marked('routes/app/queue/+page.svelte', 'api.queueStop(q.id)', 'control');
  for (const h of ['api.queueStart(q.id)', 'requeue(q)}', 'elsewhereFor(q)}', "answered('go')}", "answered('hold')}", 'release(q)}', 'onclick={smartRoute}', 'move(i, 1)}']) marked('routes/app/queue/+page.svelte', h, 'queue');
  assert.match(read('routes/app/printers/[id]/+page.svelte'), /<Locked needs="control">\s*<PrinterControlPanel/);
  assert.match(read('lib/components/PrinterProgressPanel.svelte'), /<div data-needs="control" class="jobctl"/);
});
