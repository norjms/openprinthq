// What someone typed or chose for a step that asks for the password first, so it is still there when they come back
// from typing it: the hub goes to sign in and back, which loads the page afresh. Kept in this tab only, for the same
// person, for a few minutes, and dropped when the sign-in ends (static/session-guard.js, KEPT).
const KEY = (page) => `ahub_draft_${page}`;
const FOR = 15 * 60 * 1000;

function drop(page) { try { sessionStorage.removeItem(KEY(page)); } catch { /* storage off */ } }

// Runs the step. If the hub wants the password first, what stays behind the question; otherwise it is forgotten.
export async function withDraft(page, who, what, step) {
  try { sessionStorage.setItem(KEY(page), JSON.stringify({ who, at: Date.now(), ...what })); } catch { /* storage off */ }
  try {
    const r = await step();
    drop(page);
    return r;
  } catch (e) {
    if (!e?.again) drop(page);
    throw e;
  }
}

// What was kept, once: the next visit starts empty.
export function takeDraft(page, who) {
  let d = null;
  try { d = JSON.parse(sessionStorage.getItem(KEY(page)) || 'null'); } catch { /* storage off, or not ours */ }
  drop(page);
  return d && d.who === who && Date.now() - d.at < FOR ? d : null;
}
