// What the home program keeps on its own disk: the camera switch, and suggestions until they are in Jira.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { checkSuggestion } from '../relay/relay.mjs';

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export class Box {
  constructor(dir) { this.dir = dir; mkdirSync(join(dir, 'suggestions'), { recursive: true, mode: 0o700 }); }
  write(name, v) { const f = join(this.dir, name), fd = openSync(f + '.new', 'w', 0o600); writeSync(fd, JSON.stringify(v)); fsyncSync(fd); closeSync(fd); renameSync(f + '.new', f); }
  read(name) { try { return JSON.parse(readFileSync(join(this.dir, name), 'utf8')); } catch { return null; } }

  /** Cameras are off until someone at home turns them on, and off when the switch cannot be read. */
  cameras() { return this.read('switch.json')?.cameras === true; }
  camera(n) { return this.cameras() && !(this.read('switch.json')?.off || []).includes(n); }
  turn(cameras, off) { this.write('switch.json', { cameras: cameras === true, off: (Array.isArray(off) ? off : []).filter(Number.isInteger).slice(0, 99), at: new Date().toISOString() }); }

  /** Checked again here: the mailbox is on the internet, so nothing it says is taken as it is. */
  keep(s) {
    if (!s || !ID.test(s.id || '')) return false;
    const name = join('suggestions', `${s.id}.json`);
    if (existsSync(join(this.dir, name))) return true;
    const r = checkSuggestion({ ...s, took: 1e6, website: '' });
    this.write(name, r.ok ? { id: s.id, at: /^\d{4}-[\d:T.Z-]{6,24}$/.test(s.at || '') ? s.at : new Date().toISOString(), ...r.ok, filed: null } : { id: s.id, filed: 'not kept' });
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
