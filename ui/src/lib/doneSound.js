// The sound for a print that is done (Settings, Just for you), for every app that shares the sidebar. The hub's counts carry
// `last_done` for a person who turned it on: a page plays the sound when that changes. With several pages open, the
// one that sees it first plays it.
const KEPT = 'ophq-last-done';

/** Whether this page should play now: `was` and `is` are last_done before and after, null while the sound is off. */
export function shouldPlay(was, is, store = globalThis.localStorage) {
  if (was == null || is == null || was === is || !is) return false;
  try {
    if (store.getItem(KEPT) === String(is)) return false;
    store.setItem(KEPT, String(is));
  } catch { /* no storage: every open page plays it */ }
  return true;
}

let ctx = null;
/** Two soft notes, made here so that nothing has to be fetched. False when the browser wants a click on the page first. */
export async function playDone() {
  try {
    ctx ??= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 300))]);
    if (ctx.state !== 'running') return false;
    [[659.25, 0], [880, 0.18]].forEach(([hz, at]) => {
      const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + at;
      o.type = 'sine'; o.frequency.value = hz;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + 0.9);
      o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 1);
    });
    return true;
  } catch { return false; }
}
