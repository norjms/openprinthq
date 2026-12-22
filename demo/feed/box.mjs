// What the home program keeps on its own disk: the camera switch, and suggestions until they are in Jira.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { checkSuggestion } from '../relay/relay.mjs';

const MOST = 1000;                                          // suggestions waiting here; more stay in the mailbox, which has its own limit
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export class Box {
  constructor(dir) {
    this.dir = dir; mkdirSync(join(dir, 'suggestions'), { recursive: true, mode: 0o700 });
    const s = this.read('switch.json');
    this.on = existsSync(join(dir, 'cameras-on')) && !!s; this.off = Array.isArray(s?.off) ? s.off.filter(Number.isInteger) : [];
  }
  write(name, v) { const f = join(this.dir, name), fd = openSync(f + '.new', 'w', 0o600); writeSync(fd, JSON.stringify(v)); fsyncSync(fd); closeSync(fd); renameSync(f + '.new', f); }
  read(name) { try { return JSON.parse(readFileSync(join(this.dir, name), 'utf8')); } catch { return null; } }

  /** Cameras are off until someone at home turns them on, and off when the switch cannot be read. */
  cameras() { return this.on; }
  camera(n) { return this.on && !this.off.includes(n); }
  /** One change at a time. Off counts from this moment, even if the disk is full: it is a file taken away, not one written. */
  turn({ all, camera, on }) {
    if (all === false) { this.on = false; rmSync(join(this.dir, 'cameras-on'), { force: true }); return; }
    if (all !== true && !(Number.isInteger(camera) && camera > 0 && camera < 100 && typeof on === 'boolean')) return;
    if (all !== true) { this.off = this.off.filter((n) => n !== camera); if (!on) this.off.push(camera); }
    this.write('switch.json', { off: this.off, at: new Date().toISOString() });
    if (all === true) { this.write('cameras-on', {}); this.on = true; }
  }

  /** Checked again here: the mailbox is on the internet, so nothing it says is taken as it is. */
  keep(s) {
    if (!s || !ID.test(s.id || '')) return false;
    const name = join('suggestions', `${s.id}.json`);
    if (existsSync(join(this.dir, name))) return true;
    const r = checkSuggestion({ ...s, took: 1e6, website: '' });
    if (!r.ok) return true;                                 // not something the form could have sent: the mailbox may drop it
    if (this.waiting().length >= MOST) return false;
    this.write(name, { id: s.id, at: /^\d{4}-[\d:T.Z-]{6,24}$/.test(s.at || '') ? s.at : new Date().toISOString(), ...r.ok, filed: null });
    return true;
  }
  waiting() { return readdirSync(join(this.dir, 'suggestions')).filter((f) => f.endsWith('.json')).map((f) => this.read(join('suggestions', f))).filter((s) => s && !s.filed).sort((a, b) => a.at.localeCompare(b.at)); }
  /** In Jira now: what the visitor wrote and their address are dropped here too. */
  filed(id, key) {
    if (!ID.test(id || '') || !/^[A-Z][A-Z0-9]+-\d+$/.test(key || '')) return false;
    const s = this.read(join('suggestions', `${id}.json`));
    if (!s) return false;
    this.write(join('suggestions', `${id}.json`), { id, at: s.at, filed: key });
    return true;
  }
}
