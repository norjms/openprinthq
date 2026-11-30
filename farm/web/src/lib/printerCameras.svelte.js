// The shared, live camera list of one printer: the Cameras panel, the live view bar, the page's background feed
// and the camera tab all read the same object, so a camera added, renamed or chosen in one shows in the others
// at once. The choice of camera is kept per printer in this browser.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { api } from '$lib/api';
import { camerasOf, currentCamera } from '$lib/cameraChoice.js';

const KEY = (id) => `ophq_cam_choice_${id}`;

class PrinterCameraList {
  list = $state(null);    // null = not loaded yet
  error = $state(null);
  chosen = $state(null);
  #loading = null;

  constructor(printerId) {
    this.printerId = String(printerId);
    try { this.chosen = localStorage.getItem(KEY(this.printerId)); } catch { /* private mode */ }
  }

  get enabled() { return (this.list || []).filter((c) => c.enabled); }
  get current() { return currentCamera(this.list, this.chosen); }

  load(force = false) {
    if (this.#loading && !force) return this.#loading;
    this.#loading = (async () => {
      try {
        const r = await api.cameras();
        this.list = camerasOf(r?.streams, this.printerId);
        this.error = null;
      } catch (e) {
        if (this.list === null) this.list = [];
        this.error = e?.message || 'Could not load the cameras.';
      } finally { this.#loading = null; }
    })();
    return this.#loading;
  }

  select(streamName) {
    this.chosen = streamName;
    try { localStorage.setItem(KEY(this.printerId), streamName); } catch { /* private mode */ }
  }
}

const lists = new Map();

/** The one camera list of this printer, loading it the first time it is asked for. */
export function printerCameras(printerId) {
  const id = String(printerId);
  let l = lists.get(id);
  if (!l) { l = new PrinterCameraList(id); lists.set(id, l); l.load(); }
  return l;
}
