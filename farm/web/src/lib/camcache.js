// The last frame of each camera, kept in localStorage under the camera's stream name.
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The point of this cache is the first second of a page load. A camera frame
// arrives over the connector relay in a few hundred milliseconds at best, and a
// grid of empty rectangles for that long makes the whole app feel dead. Showing
// the last frame instantly, then replacing it, costs nothing and reads as
// responsive.
//
// It is a PLACEHOLDER, never a feed. A cached frame can be minutes old, and
// anything displaying one has to say so; that is what the SNAPSHOT badge and the
// `stale` styling in CameraImg are for. Treating this as a cheap live view is
// exactly the confusion the badge exists to prevent.
//
// Why this file exists at all: the cache used to live inside CameraImg, encoding
// the frame at full sensor resolution and then throwing the result away if it
// came out over 300KB. Measured against the real cameras, a 1680x1080 frame
// encodes to ~340KB and a 1920x1056 to ~338KB, so the guard silently rejected
// them and only one printer in three ever cached anything. The feature had been
// a no-op since it was written. Downscaling first brings the same frames to
// 21-47KB, which is both under any sane cap and plenty for a placeholder.
const PREFIX = 'ophq_cam_';
const CHOICE = `${PREFIX}choice_`;     // which camera was picked (printerCameras.svelte.js): not a frame
const KEY = (id) => `${PREFIX}${id}`;

// Wide enough for a detail view at 2x, small enough that a dozen of them fit in
// localStorage with room to spare.
const MAX_W = 640;
const QUALITY = 0.5;

// localStorage is ~5MB per origin and is shared with everything else the app
// keeps there. At ~45KB a frame this is well under a megabyte, and it bounds the
// damage on an instance with a lot of printers.
const MAX_ENTRIES = 16;
const MAX_BYTES = 250_000;   // a single frame this big means downscaling failed

function entries() {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(PREFIX) && !k.startsWith(CHOICE)) out.push(k);
    }
  } catch { /* private mode, disabled storage */ }
  return out;
}

function parse(raw) {
  if (!raw) return null;
  // Entries written before this module was extracted are a bare data URL.
  if (raw.startsWith('data:')) return { d: raw, t: 0 };
  try {
    const o = JSON.parse(raw);
    return o && typeof o.d === 'string' ? { d: o.d, t: Number(o.t) || 0, p: o.p ?? null } : null;
  } catch { return null; }
}

/** The cached frame of a camera, or null. `{ d: dataUrl, t: epochMs, p: printerId }`. */
export function readFrame(id) {
  try { return parse(localStorage.getItem(KEY(id))); } catch { return null; }
}

/** The newest cached frame of any camera of this printer, for when nobody has said yet which cameras it has. */
export function lastFrameOf(printerId) {
  let best = null;
  try {
    for (const k of entries()) {
      const e = parse(localStorage.getItem(k));
      if (e && e.p != null && String(e.p) === String(printerId) && (!best || e.t > best.t)) best = e;
    }
  } catch { /* private mode, disabled storage */ }
  return best;
}

/** How long ago this camera's frame was cached, in ms. Infinity if never. */
export function frameAge(id) {
  const e = readFrame(id);
  return e && e.t ? Date.now() - e.t : Infinity;
}

/**
 * Forget the frames of every camera that is not switched on in `streams`, the farm's whole camera list as this person
 * may see it: one that was removed, or a printer they no longer have access to.
 */
export function keepFrames(streams) {
  if (!Array.isArray(streams)) return;
  const keep = new Set(streams.filter((c) => c.enabled).map((c) => KEY(c.stream_name)));
  for (const k of entries()) {
    if (!keep.has(k)) { try { localStorage.removeItem(k); } catch { /* */ } }
  }
}

function evictOldest() {
  const all = entries()
    .map((k) => ({ k, t: (parse(localStorage.getItem(k)) || { t: 0 }).t }))
    .sort((a, b) => a.t - b.t);
  const victim = all[0];
  if (victim) { try { localStorage.removeItem(victim.k); } catch { /* */ } return true; }
  return false;
}

/**
 * Encode an already-loaded, same-origin <img>, or a <video> that shows a picture, down to a small JPEG and store it.
 * Silently does nothing if the canvas is tainted, storage is unavailable, or the
 * frame will not shrink far enough, a missing placeholder is a cosmetic loss.
 */
export function writeFrame(id, img, printerId = null) {
  const w = img?.naturalWidth || img?.videoWidth;
  const h = img?.naturalHeight || img?.videoHeight;
  if (!id || !w || !h) return false;
  let data;
  try {
    const scale = Math.min(1, MAX_W / w);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * scale));
    c.height = Math.max(1, Math.round(h * scale));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    data = c.toDataURL('image/jpeg', QUALITY);
  } catch { return false; }
  if (!data || data.length > MAX_BYTES) return false;

  const payload = JSON.stringify({ d: data, t: Date.now(), p: printerId });
  for (let attempt = 0; attempt < MAX_ENTRIES; attempt++) {
    try {
      localStorage.setItem(KEY(id), payload);
      // Trim after a successful write so the cap is enforced even when nothing
      // ever throws.
      while (entries().length > MAX_ENTRIES) { if (!evictOldest()) break; }
      return true;
    } catch {
      // Out of quota, or something else filled the store. Make room and retry
      // rather than losing the frame outright.
      if (!evictOldest()) return false;
    }
  }
  return false;
}

/** Load one frame over the network and cache it. Resolves either way. */
export function fetchAndCache({ key, printerId, url }) {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => { writeFrame(key, img, printerId); resolve(true); };
    img.onerror = () => resolve(false);
    img.src = url;
  });
}

/**
 * Warm the cache for a set of cameras (`{ key, printerId, url }`), skipping any whose frame is already
 * fresher than `maxAgeMs`.
 *
 * Deliberately serial with a small gap. This runs in the background on every app
 * page, and the frames travel over the same connector tunnel that carries print
 * control; a burst of parallel snapshot requests to compete with that is a poor
 * trade for filling a cache nobody is waiting on.
 */
export async function warm(cameras, { maxAgeMs = 5 * 60_000, limit = MAX_ENTRIES } = {}) {
  let done = 0;
  for (const cam of cameras.slice(0, limit)) {
    if (frameAge(cam.key) < maxAgeMs) continue;
    await fetchAndCache(cam);
    done++;
    await new Promise((r) => setTimeout(r, 250));
  }
  return done;
}
