// Is a logo too light to read on white paper? It looks at the picture's own pixels, leaving out what is see-through.
// SPDX-License-Identifier: AGPL-3.0-or-later

/** The mean lightness, 0 to 1, of the pixels that are there; null for an empty picture. `data` is RGBA. */
export function lightness(data) {
  let sum = 0, weight = 0;
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    if (a < 0.1) continue;
    sum += a * (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
    weight += a;
  }
  return weight ? sum / weight : null;
}

/** True for a picture that is drawn mostly in light colors on a see-through ground. */
export function tooLightForPaper(img) {
  try {
    const w = 120, h = Math.max(1, Math.round(w * (img.naturalHeight || 1) / (img.naturalWidth || 1)));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);
    return (lightness(ctx.getImageData(0, 0, w, h).data) ?? 0) > 0.75;
  } catch { return false; }
}
