// Takes the chapters of the user guide from docs/ and hands them to Starlight.
// The files in docs/ stay the only copy, unchanged: the hub's own Help page reads the same ones. What Starlight needs
// on top (a title, a description, the link to the file on GitHub) is worked out here, and what this writes to
// src/content/docs is never committed.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const docs = join(repo, 'docs');
const out = join(here, '../src/content/docs');
if (!existsSync(join(docs, 'guide.md'))) {
  console.error(`No docs/guide.md in ${repo}.`);
  process.exit(1);
}

const GITHUB = 'https://github.com/norjms/openprinthq';
const base = '/guide';
// guide.md is the front page; guide-install.md becomes /install/. A new docs/guide-*.md is picked up by itself.
const chapters = readdirSync(docs).filter((f) => /^guide(-[a-z0-9-]+)?\.md$/.test(f));
const slug = (file) => (file === 'guide.md' ? 'index' : file.slice('guide-'.length, -'.md'.length));
const address = (file) => (file === 'guide.md' ? `${base}/` : `${base}/${slug(file)}/`);

/** A link in a chapter: another chapter opens here, any other file of the repository on GitHub. */
function linkTo(href) {
  if (/^(https?:|mailto:|#)/.test(href)) return href;
  const [path, hash] = href.split('#');
  const tail = hash ? `#${hash}` : '';
  if (chapters.includes(path)) return address(path) + tail;
  const file = path.startsWith('../') ? path.replace(/^(\.\.\/)+/, '') : `docs/${path}`;
  if (!existsSync(join(repo, file))) throw new Error(`a link leads to ${file}, which does not exist`);
  return `${GITHUB}/blob/main/${file}${tail}`;
}

const plain = (s) => s.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`]/g, '').replace(/\s+/g, ' ').trim();

/** The day the chapter itself last changed. Left out in a copy without history, where git would give a wrong day. */
function changed(file) {
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    if (git('rev-parse', '--is-shallow-repository') !== 'false') return '';
    return git('log', '-1', '--format=%cs', '--', `docs/${file}`);
  } catch { return ''; }
}

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'guide'), { recursive: true });
for (const picture of readdirSync(join(docs, 'guide'))) copyFileSync(join(docs, 'guide', picture), join(out, 'guide', picture));

for (const file of chapters) {
  const text = readFileSync(join(docs, file), 'utf8').replace(/\r\n/g, '\n');
  const title = text.match(/^# (.+)\n/);
  if (!title) throw new Error(`docs/${file} does not begin with a title`);
  let fenced = false;
  const body = text.slice(title[0].length).split('\n').map((line) => {
    if (/^\s*```/.test(line)) { fenced = !fenced; return line; }
    if (fenced) return line;
    // A link's words may start on the line before, so only its end is looked for.
    return line
      .replace(/!\[([^\]]*)\]\((guide\/[^)]+)\)/g, '![$1](./$2)')
      .replace(/\]\((?!\.\/guide\/)([^)\s]+)\)/g, (_, href) => `](${linkTo(href)})`);
  }).join('\n');
  const intro = plain(body.trim().split(/\n\s*\n/)[0]);
  const meta = {
    title: plain(title[1]),
    description: intro.length > 180 ? `${intro.slice(0, 177).replace(/\s+\S*$/, '')}...` : intro,
    editUrl: `${GITHUB}/edit/main/docs/${file}`
  };
  const day = changed(file);
  const head = Object.entries(meta).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n') + (day ? `\nlastUpdated: ${day}` : '');
  writeFileSync(join(out, `${slug(file)}.md`), `---\n${head}\n---\n${body}`);
}
console.log(`${chapters.length} pages from ${docs}`);
