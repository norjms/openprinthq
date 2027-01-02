// Per-user appearance store
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Holds the live appearance config (colors, transparency, text scale, a11y, branding,
// navigation). `load()` pulls the saved config from the control-plane and
// applies it; `save()` persists it, applies it, and refreshes the pre-paint
// cookie. Branding (site name / tagline / logo) is read reactively by Logo,
// Footer, the hero, printed outputs, and page <title>s.

import { writable, derived, get } from 'svelte/store';
import { api } from '#lib/api.js';
import { base } from '#lib/base.js';
import { underHub } from '#lib/settingsHome.js';
import { onColors } from 'openprinthq-ui/colors';
import {
  DEFAULT_A11Y, DEFAULT_CONFIG, DEFAULT_BRANDING, normalizeConfig,
  applyAppearance, writeAppearanceCookie, resolveLogo
} from '#lib/theme.js';

export const appearance = writable(normalizeConfig(DEFAULT_CONFIG));
export const branding = derived(appearance, ($a) => $a.branding || { ...DEFAULT_BRANDING });
// The shop's logo. Under a hub there is one, the hub's (Settings, Shop and orders): the phone app, the printed reports
// and the license page all show it. A farm on its own keeps its own, in its saved look.
const hubLogo = writable('');
export const activeLogo = underHub(base) ? derived(hubLogo, (l) => l) : derived(appearance, ($a) => resolveLogo($a.branding));
let askedHub = false;
export async function loadHubLogo() {
  if (!underHub(base) || askedHub) return;
  askedHub = true;
  try {
    const r = await fetch('/api/brand/v1');   // anyone may read it
    const src = r.ok ? (await r.json()).wordmark : '';
    if (typeof src === 'string' && src.startsWith('/api/brand/')) hubLogo.set(src);
  } catch { /* the name stands in its place */ }
}

let loaded = false;
// What this person chose in the hub's Settings, Just for you (the hub's list of pages brings it, `look`): it goes
// before the farm's own saved look, on this screen only. Never saved with the farm's.
let mine = null;
const shown = (cfg) => (mine ? { ...cfg, ...(mine.transparency ? { transparency: mine.transparency } : {}),
  ...(mine.textScale ? { textScale: mine.textScale } : {}), ...(mine.a11y ? { a11y: mine.a11y } : {}), ...(mine.colors || {}) } : cfg);
// Under a hub the colors are the hub's alone. Until it has answered, the page keeps those it was painted with (app.html).
const show = (cfg) => { applyAppearance(shown(cfg), undefined, !underHub(base) || !!mine); writeAppearanceCookie(shown(cfg)); };

/** The person's own look, from the hub: { reduce_transparency, text_scale, a11y, accent, tint }, only what they chose. */
export function useLook(look) {
  mine = look ? {
    // The hub says "reduce transparency"; the farm keeps "glass on or off".
    transparency: { on: 'off', off: 'on', auto: 'auto' }[look.reduce_transparency],
    textScale: look.text_scale,
    a11y: look.a11y && Object.fromEntries(Object.keys(DEFAULT_A11Y).map((k) => [k, look.a11y.includes(k)])),
    colors: { accent: look.accent || '', tint: look.tint || '' }
  } : null;
  show(get(appearance));
}

/** Colors changed on another open page of this browser, the hub's Settings for one, show here too. Returns a stop function. */
export function followColors() {
  return onColors((colors) => {
    if (underHub(base)) mine = { ...mine, colors };
    else appearance.update((c) => ({ ...c, ...colors }));
    applyAppearance(shown(get(appearance)));
  });
}

let authedLoaded = false; // true once the signed-in user's own config loaded

// Fetch + apply the saved config. Safe to call on any page; no-ops if unauthed.
export async function loadAppearance() {
  if (loaded) return get(appearance);
  loaded = true;
  try {
    // GET /api/appearance returns { config: <saved-or-null> }. Unwrap it before
    // normalizing, or the saved settings would be read as empty.
    const resp = await api.appearance();
    const cfg = normalizeConfig(resp?.config ?? resp);
    appearance.set(cfg);
    show(cfg);
    authedLoaded = true;
    return cfg;
  } catch {
    // Not signed in, no instance or offline: keep defaults (cookie already applied pre-paint).
    return get(appearance);
  }
}

// Public SITE branding for logged-out visitors: fetch the host owner's branding
// and merge ONLY the branding into the store, leaving the visitor's own
// settings untouched. Authed branding always wins, so this no-ops
// once the signed-in config has loaded (and never fetches for signed-in users).
export async function loadPublicBranding() {
  if (authedLoaded) return get(appearance);
  try {
    const resp = await api.pubBranding();
    if (authedLoaded) return get(appearance); // signed-in config arrived first
    const b = resp?.branding;
    if (b && typeof b === 'object' && Object.keys(b).length) {
      const cur = get(appearance);
      const cfg = normalizeConfig({ ...cur, branding: { ...cur.branding, ...b } });
      appearance.set(cfg);
      applyAppearance(shown(cfg), undefined, false); // refreshes the favicon if branded
    }
  } catch { /* offline or no owner: keep the built-in name */ }
  return get(appearance);
}

// Apply a config locally (live preview) without persisting.
export function applyLocal(cfg) {
  const norm = normalizeConfig(cfg);
  appearance.set(norm);
  show(norm);
  return norm;
}

// Persist to the server (and apply locally).
export async function saveAppearance(cfg) {
  const norm = applyLocal(cfg);
  await api.saveAppearance(norm);
  return norm;
}
