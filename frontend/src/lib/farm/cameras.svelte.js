// Whether each of the farm's printers has a camera, shared by every camera picture on the hub (CameraTile.svelte),
// so a printer without one is never asked for pictures. Read when a tile opens and again at most every 30 s while
// one is on screen, so a camera added on the farm shows up on its own.
import { api } from '$lib/api.js';

const AGAIN_MS = 30_000;

class FarmCameras {
  states = $state(null);     // { printer name: 'on' | 'off' | 'none' | null }; null until the first answer
  #at = -Infinity;
  #loading = false;

  /** 'on', 'off' or 'none'; null when the farm cannot say; undefined until it has been asked. */
  of(name) { return this.states === null ? undefined : (this.states[name] ?? null); }

  async refresh() {
    if (this.#loading || Date.now() - this.#at < AGAIN_MS) return;
    this.#loading = true;
    try { this.states = (await api.get('/api/farm/cameras')).cameras || {}; }
    catch { this.states ??= {}; }        // keep what is known; with nothing known, ask for pictures as usual
    finally { this.#at = Date.now(); this.#loading = false; }
  }
}

export const farmCameras = new FarmCameras();
