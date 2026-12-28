import test from 'node:test';
import assert from 'node:assert/strict';
import { readTimes, priceFault, priceSettings, quietSettings } from '../src/lib/dayTimes.js';

test('an engine without these settings shows nothing', () => {
  assert.equal(readTimes({ currency: 'USD' }), null);
  assert.equal(readTimes(null), null);
});

test('what is saved reads back the same', () => {
  const slots = [{ from: '23:00', to: '07:00', price: '0.09' }];
  const quiet = { on: true, from: '21:30', to: '08:00' };
  const t = readTimes({ ...priceSettings(true, slots, 'America/Chicago'), ...quietSettings(quiet, 'America/Chicago') });
  assert.deepEqual(t, { zone: 'America/Chicago', byTime: true, otherSource: 'fixed', slots, quiet });
});

test('without a time the one price stays in use', () => {
  assert.equal(priceSettings(true, [], 'UTC').energy_price_source, 'fixed');
  assert.equal(priceSettings(false, [], 'UTC', readTimes({ queue_no_new_jobs: '', energy_price_source: 'homeassistant' }).otherSource).energy_price_source, 'homeassistant');
  assert.equal(readTimes({ queue_no_new_jobs: '', energy_price_times: 'broken' }).slots.length, 0);
});

test('a price or a time that is missing is said in words', () => {
  assert.equal(priceFault([{ from: '23:00', to: '07:00', price: '0' }]), '');
  assert.match(priceFault([{ from: '23:00', to: '07:00', price: '' }]), /price/);
  assert.match(priceFault([{ from: '07:00', to: '07:00', price: '1' }]), /differ/);
  assert.match(priceFault([{ from: '', to: '07:00', price: '1' }]), /start and an end/);
});
