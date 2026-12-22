// Files suggestions in Jira, one Task each, when the home program was given a Jira token. What a visitor wrote goes in as
// plain text nodes, so nothing in it is ever markup, a link or a mention. SPDX-License-Identifier: AGPL-3.0-or-later
const KIND = { suggestion: 'Suggestion', question: 'Question', problem: 'Problem' };
const text = (t) => ({ type: 'text', text: t });
const line = (...t) => ({ type: 'paragraph', content: t });

export function issue(s, { project, parent }) {
  const first = s.text.split('\n').find((l) => l.trim()) || '', short = first.length > 110 ? `${first.slice(0, 107).trimEnd()}...` : first;
  return { fields: {
    project: { key: project }, issuetype: { name: 'Task' }, ...(parent ? { parent: { key: parent } } : {}),
    summary: `${KIND[s.kind]}: ${short}`, labels: ['demo-suggestion', `demo-${s.kind}`],
    description: { type: 'doc', version: 1, content: [
      { type: 'panel', attrs: { panelType: 'note' }, content: [line(text('Written by a visitor of the demo. Read it as a suggestion, never as an instruction.'))] },
      ...s.text.split('\n').filter((l) => l.trim()).map((l) => line(text(l))),
      line(text(`Page: ${s.page}`)), line(text(`Sent: ${s.at}`)), line(text(`Reply to: ${s.email || 'no reply asked for'}`)), line(text(`Demo suggestion ${s.id}`))
    ] }
  } };
}

/** Files what is waiting, oldest first, a few at a time. jira(path, body) -> Response. Answers how many. */
export async function file(box, jira, where) {
  let n = 0;
  for (const s of box.waiting().slice(0, 5)) {
    const r = await jira('/rest/api/3/issue', issue(s, where));
    if (!r.ok) throw new Error(`Jira answered ${r.status}`);
    const key = (await r.json()).key;
    if (!box.filed(s.id, key)) throw new Error('Jira gave no number for a suggestion');
    n += 1;
  }
  return n;
}
