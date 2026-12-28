// The shared, live camera list of one printer: the Cameras panel, the live view bar, the page's background feed
// and the camera tab all read the same object, so a camera added, renamed or chosen in one shows in the others
// at once. The choice of camera is kept per printer in this browser.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { api } from '#lib/api.js';
import { camerasOf, currentCamera, hasCamera } from '#lib/cameraChoice.js';
import { keepFrames } from '#lib/camcache.js';

const KEY = (id) => `ophq_cam_choice_${id}`;
function choiceOf(id) { try { return localStorage.getItem(KEY(id)); } catch { return null; /* private mode */ } }

class PrinterCameraList {
  list = $state(null);    // null = not loaded yet
  error = $state(null);
  chosen = $state(null);
  // true or false once the server has said so; null before, and when it could not be asked (then the live view
  // tries the engine, as it did before there was a list).
  has = $state(null);
  #loading = null;

  constructor(printerId) {
    this.printerId = String(printerId);
    this.chosen = choiceOf(this.printerId);
  }

  get enabled() { return (this.list || []).filter((c) => c.enabled); }
  get current() { return currentCamera(this.list, this.chosen); }
  /** Whether to show a live view: the printer has a camera, or the list was asked for and nobody could say. */
  get show() { return this.has ?? this.list !== null; }
  /** What to say in place of a live view. */
  get noneText() { return this.list?.length ? 'Camera switched off' : 'No camera'; }

  load(force = false) {
    if (this.#loading && !force) return this.#loading;
    this.#loading = (async () => {
      try {
        const r = await api.cameras();
        this.list = camerasOf(r?.streams, this.printerId);
        this.has = hasCamera(r?.streams, this.printerId);
        this.error = null;
        keepFrames(r?.streams);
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

/** Which of the farm's printers have a camera, for pages that show many: one read of the same list. */
class CameraPresence {
  streams = $state(null);
  asked = $state(false);

  async load() {
    try { this.streams = (await api.cameras())?.streams ?? null; keepFrames(this.streams); } catch { /* keep what is known */ }
    this.asked = true;
    return this;
  }

  /** The camera this printer's live view shows, the one picked on its page included; null when not known. */
  current(printerId) { return currentCamera(camerasOf(this.streams, printerId), choiceOf(printerId)); }
  /** true, false, or null when not known. */
  has(printerId) { return hasCamera(this.streams, printerId); }
  /** Whether to show this printer's picture: it has a camera, or the list was asked for and nobody could say. */
  show(printerId) { return this.has(printerId) ?? this.asked; }
}

export const cameraPresence = new CameraPresence();
