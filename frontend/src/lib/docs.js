// The guides of docs/ on the hub's Help page. They are built into the hub, so they are the ones of the version that
// runs here and they open without the internet.
import { Marked } from 'marked';

const FILES = import.meta.glob('../../../docs/*.md', { query: '?raw', import: 'default', eager: true });
// The pictures of the user guide, by the path a guide names them with.
const PICTURES = Object.fromEntries(Object.entries(import.meta.glob('../../../docs/guide/*.jpg', { query: '?url', import: 'default', eager: true })).map(([p, u]) => [`guide/${p.split('/').pop()}`, u]));
const text = Object.fromEntries(Object.entries(FILES).map(([p, t]) => [p.split('/').pop().replace(/\.md$/, ''), t]));

const GROUPS = [
  ['User guide', ['guide', 'guide-install', 'guide-first-steps', 'guide-add-printer', 'guide-filament', 'guide-first-print', 'guide-models', 'guide-slicers', 'guide-queue', 'guide-shop', 'guide-phone', 'guide-connections', 'guide-cameras', 'guide-printer-care', 'guide-backups']],
  ['Every day', ['farm', 'files', 'add-by-url', 'filament-mapping', 'alerts', 'printer-errors', 'stores', 'crafts']],
  ['Apps and phones', ['push', 'apps', 'desktop-app']],
  ['Setting up', ['install-by-hand', 'sign-in', 'updates', 'brand', 'configuration']],
  ['For developers', ['mobile-api', 'nav-api', 'setup-api']]
];
const titleOf = (id) => (text[id].match(/^#\s+(.+)$/m)?.[1] || id).replace(/`/g, '').replace(/^First-run setup API.*/, 'First-run setup API');

export const guides = GROUPS.map(([label, ids]) => ({ label, items: ids.filter((id) => text[id]).map((id) => ({ id, title: titleOf(id) })) }));
export const hasGuide = (id) => guides.some((g) => g.items.some((i) => i.id === id));

/** The guides with every one of these words, each with the first line that has one. */
export function findGuides(q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return guides;
  return guides.map((g) => ({ label: g.label, items: g.items.flatMap((i) => {
    const t = text[i.id], low = t.toLowerCase();
    if (!words.every((w) => low.includes(w))) return [];
    const line = t.split('\n').find((l) => !l.startsWith('#') && words.some((w) => l.toLowerCase().includes(w))) || '';
    return [{ ...i, line: line.replace(/[`*|#>]/g, ' ').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim().slice(0, 110) }];
  }) })).filter((g) => g.items.length);
}

const REPO = 'https://github.com/norjms/openprinthq/blob/main/';
export const anchor = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');

/** Where a link in a guide goes: another guide opens here, anything else of the repository on GitHub. */
export function linkTo(href) {
  if (/^(https?:|mailto:|#)/.test(href)) return href;
  const [path, hash] = href.split('#');
  const id = path.replace(/^(\.\/|docs\/)/, '').replace(/\.md$/, '');
  if (hasGuide(id)) return `/help?guide=${id}${hash ? `#${hash}` : ''}`;
  return REPO + (path.startsWith('../') ? path.replace(/^(\.\.\/)+/, '') : `docs/${path}`);
}

const md = new Marked({
  renderer: {
    heading({ tokens, depth }) {
      const html = this.parser.parseInline(tokens);
      return `<h${depth} id="${anchor(tokens.map((x) => x.text ?? x.raw).join(''))}">${html}</h${depth}>\n`;
    },
    link({ href, tokens }) {
      const to = linkTo(href);
      return `<a href="${to.replace(/"/g, '&quot;')}"${/^https?:/.test(to) ? ' target="_blank" rel="noopener"' : ''}>${this.parser.parseInline(tokens)}</a>`;
    },
    image({ href, text: alt }) {
      const q = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
      return PICTURES[href] ? `<img src="${q(PICTURES[href])}" alt="${q(alt)}" loading="lazy">` : q(alt);
    },
    table(token) {
      const row = (cells, tag) => `<tr>${cells.map((c) => `<${tag}>${this.parser.parseInline(c.tokens)}</${tag}>`).join('')}</tr>`;
      return `<div class="scroll-x"><table class="grid"><thead>${row(token.header, 'th')}</thead><tbody>${token.rows.map((r) => row(r, 'td')).join('')}</tbody></table></div>`;
    }
  }
});

export const guideHtml = (id) => (hasGuide(id) ? md.parse(text[id]) : '');
