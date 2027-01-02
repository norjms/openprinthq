import { THEMES, DEFAULT_THEME, resolveTheme, applyTheme } from 'openprinthq-ui/themes';
import { toColor, setColors, keepColors, keptColors, onColors } from 'openprinthq-ui/colors';
import { api } from './api.js';

// The person's look: a named theme from openprinthq-ui (glass-dark is the only one), their own accent and background
// color, whether to reduce transparency, the text size and the accessibility aids. Saved on their hub account so it follows them between devices, and in the browser
// so the first paint (app.html) is already right. The farm's pages and Laser follow it too (GET /api/nav/v1, look). Older saved
// skins resolve to the default theme.
export { THEMES };
// Reduce transparency: follow the device, or always solid panels (on), or always glass (off).
export const REDUCE = { auto: 'Match my device', on: 'On', off: 'Off' };
export const SCALE = [0.85, 1.5];
// Each is a mark on <html> that openprinthq-ui's base.css goes by.
export const AIDS = { underline: 'Underline all links', focus: 'Strong focus outline', targets: 'Larger buttons and boxes', font: 'Easier letters', motion: 'Less motion and animation' };
const MARK = { underline: 'on', focus: 'strong', targets: 'large', font: 'legible', motion: 'reduce' };
// accent and tint are '' or #rrggbb; adjusted says what had to move to stay readable (openprinthq-ui, colors.js).
export const look = $state({ theme: DEFAULT_THEME, reduce: 'auto', scale: 1, a11y: [], accent: '', tint: '', adjusted: {} });

function store(k, v) { try { localStorage.setItem(k, v); } catch {} }

export function apply(next = {}) {
  look.theme = resolveTheme(next.theme ?? look.theme);
  const reduce = next.reduce ?? look.reduce, scale = Number(next.scale ?? look.scale);
  look.reduce = REDUCE[reduce] ? reduce : 'auto';
  look.scale = scale >= SCALE[0] && scale <= SCALE[1] ? scale : 1;
  look.a11y = (Array.isArray(next.a11y) ? next.a11y : look.a11y).filter((k) => MARK[k]);
  look.accent = toColor(next.accent ?? look.accent);
  look.tint = toColor(next.tint ?? look.tint);
  const el = document.documentElement;
  // applyTheme takes transparency as glass on/off; "reduce transparency on" means glass off.
  applyTheme(el, look.theme, look.reduce === 'on' ? 'off' : look.reduce === 'off' ? 'on' : 'auto');
  if (look.scale === 1) el.style.removeProperty('--ophq-text-scale'); else el.style.setProperty('--ophq-text-scale', String(look.scale));
  for (const k in MARK) if (look.a11y.includes(k)) el.setAttribute('data-a11y-' + k, MARK[k]); else el.removeAttribute('data-a11y-' + k);
  look.adjusted = setColors(el, look).adjusted;
  keepColors(look);
  store('hub.theme', look.theme);
  store('hub.reduce', look.reduce);
  store('hub.scale', String(look.scale));
  store('hub.a11y', look.a11y.join(' '));
}

export function initTheme(prefs) {
  const kept = keptColors();
  try {
    kept.theme = localStorage.getItem('hub.theme') || undefined; kept.reduce = localStorage.getItem('hub.reduce') || undefined;
    kept.scale = localStorage.getItem('hub.scale') || undefined; kept.a11y = localStorage.getItem('hub.a11y')?.split(' ');
  } catch {}
  if (prefs) {      // the account knows; what this browser kept is from someone else, or from before
    kept.theme = prefs.theme || kept.theme;
    kept.reduce = prefs.reduce_transparency || kept.reduce;
    kept.scale = prefs.text_scale ?? 1;
    kept.a11y = prefs.a11y || [];
    kept.accent = prefs.accent || '';
    kept.tint = prefs.tint || '';
  }
  apply(kept);
}

/** Colors changed on another open page of this browser show here too. Returns a stop function. */
export const followColors = () => onColors(apply);

/** Show a choice without saving it (while a slider moves, or a color is being picked). */
export const preview = (next) => apply(next);

export async function setLook(next) {
  apply(next);
  try { await api.put('/api/me/prefs', { theme: look.theme, reduce_transparency: look.reduce, text_scale: look.scale, a11y: [...look.a11y], accent: look.accent, tint: look.tint }); } catch {}
}
