// The example prints with their job filled in from the catalog and from what seed_engine.py uploaded.
import { readFileSync } from 'node:fs';
const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
export const recorded = read('../seed/recorded.json');
export const catalog = read('../seed/catalog.json');
export function examples(engine) {
  const ex = read('../seed/examples.json');
  for (const e of ex.prints) {
    const p = catalog.products.find((x) => x.slug === e.slug), many = p.plates.length > 1;
    e.job = { slug: e.slug, plate: e.plate, name: `Example: ${p.name.replace(/,/g, '')}${many ? `, plate ${e.plate}` : ''}`, minutes: p.minutes[e.plate - 1], layers: engine.files[e.slug].layers[e.plate - 1] * 2,
      grams: p.grams[e.plate - 1], material: p.material, file_id: engine.files[e.slug].id };
  }
  return ex;
}
