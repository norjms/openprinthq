// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maintStatus, leftText, everyText, hoursSourceText } from '../src/lib/maintenance.js';

// As hub02's engine returned the H3C's tasks on 2026-11-30, after Log done.
const daysDone = { interval_type: 'days', interval_hours: 30, hours_until_due: 0, days_until_due: 29.9, is_due: false, is_warning: false };
const hoursOk = { interval_type: 'hours', interval_hours: 90, hours_until_due: 60, is_due: false, is_warning: false };

test('a day-based task that was just done is not due', () => {
  // hours_until_due is always 0 for day tasks; that used to read as due.
  assert.equal(maintStatus(daysDone), 'ok');
  assert.equal(leftText(daysDone), '30d left');
  assert.equal(everyText(daysDone), 'every 30d');
});

test('the engine flags decide due and soon', () => {
  assert.equal(maintStatus({ ...daysDone, is_due: true }), 'due');
  assert.equal(maintStatus({ ...daysDone, is_warning: true }), 'soon');
  assert.equal(maintStatus(hoursOk), 'ok');
  assert.equal(maintStatus({ ...hoursOk, is_due: true }), 'due');
});

test('hour-based labels', () => {
  assert.equal(leftText(hoursOk), '60h left');
  assert.equal(leftText({ ...hoursOk, hours_until_due: -4 }), '0h left');
  assert.equal(everyText(hoursOk), 'every 90h');
});

test('without the flags it falls back to what is left, by unit', () => {
  const d = { interval_type: 'days', interval_hours: 30, hours_until_due: 0, days_until_due: 12 };
  assert.equal(maintStatus(d), 'ok');
  assert.equal(maintStatus({ ...d, days_until_due: 2 }), 'soon');
  assert.equal(maintStatus({ ...d, days_until_due: -1 }), 'due');
  assert.equal(maintStatus({ interval_type: 'hours', interval_hours: 50, hours_until_due: 0 }), 'due');
});

test('where the hours come from', () => {
  assert.equal(hoursSourceText({ print_hours_source: 'printer', print_hours_reported_by: 'moonraker' }), 'from Klipper');
  assert.equal(hoursSourceText({ print_hours_source: 'printer', print_hours_reported_by: 'bambu_hotends' }), 'from its hotends');
  assert.equal(hoursSourceText({ print_hours_source: 'hub' }), 'counted by the hub');
  assert.equal(hoursSourceText({}), 'counted by the hub');
});
