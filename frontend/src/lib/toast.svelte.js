export const toasts = $state({ items: [] });
let n = 0;
export function toast(message, kind = 'ok', ms = 3500) {
  const id = ++n;
  toasts.items.push({ id, message, kind });
  setTimeout(() => { toasts.items = toasts.items.filter((t) => t.id !== id); }, ms);
}
/** What a server left out of an upload, and why: one toast for each, long enough to read. */
export function leftOut(notes) {
  const all = notes || [];
  for (const n of all.slice(0, 4)) toast(n, 'warn', 12000);
  if (all.length > 4) toast(`${all.length - 4} more, in the model's history`, 'warn', 12000);
}
export async function attempt(fn, okMsg) {
  try { const r = await fn(); if (okMsg) toast(okMsg); return r; }
  catch (e) { if (!e?.again) toast(e.message || String(e), 'bad', 7000); throw e; }
}
