import test from 'node:test';
import assert from 'node:assert/strict';
import { labelFormat, labelParts, labelUrl } from '../src/lib/labels.js';

test('a label size becomes the name the hub knows', () => {
  assert.equal(labelFormat('62x29', 1, 1, 'pdf'), 'pdf_62x29');
  assert.equal(labelFormat('own', '50.04', 30, 'png'), 'png_50x30');
  assert.equal(labelFormat('own', 25.4, 25.4, 'pdf'), 'pdf_25.4x25.4');
  assert.equal(labelFormat('own', 5, 30, 'pdf'), null);
  assert.equal(labelFormat('own', '', 30, 'pdf'), null);
  assert.equal(labelFormat('sheet', 1, 1, 'pdf'), 'pdf_avery5160');
});
test('the file asks for the picked spools', () => {
  assert.equal(labelUrl([1, 2], 'pdf_62x29', 0), '/api/mobile/v1/labels/file?targets=spool:1,spool:2&format=pdf_62x29&copies=1');
  assert.equal(labelUrl([7], 'pdf_62x29', 1, 'location'), '/api/mobile/v1/labels/file?targets=location:7&format=pdf_62x29&copies=1');
});
test('more labels than one file holds are more files, and none is left out', () => {
  const ids = Array.from({ length: 512 }, (_, i) => i + 1);
  assert.deepEqual(labelParts(ids).map((p) => [p[0], p.at(-1), p.length]), [[1, 300, 300], [301, 512, 212]]);
  assert.equal(labelParts([1, 2]).length, 1);
  assert.equal(labelUrl(ids.slice(0, 300), 'pdf_62x29').split(',').length, 300);
});
