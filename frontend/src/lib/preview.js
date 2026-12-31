// The stores that are a preview in this release: tried with pretend shops only. The hub says the same in what it tells
// about the connection (backend services/connections.py).
export const PREVIEW_STORES = ['shopify', 'etsy'];
export const isPreview = (kind) => PREVIEW_STORES.includes(kind);
export const PREVIEW_HINT = 'Tried with pretend shops only, not with a real one yet';
