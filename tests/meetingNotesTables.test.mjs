import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TableMap } from '@tiptap/pm/tables';
import { tableExtensions } from '../src/features/meeting-notes/components/tableExtensions.ts';
import { pasteTextTable, renderPastedTable } from '../src/features/meeting-notes/components/tablePaste.ts';

const headers = ['Lp.', 'Zadeklarowane działanie', 'Osoba odpowiedzialna', 'Strona', 'Termin'];
const rows = Array.from({ length: 13 }, (_, i) => [
  `${i + 1}.`, `Przygotowanie dokumentacji i przekazanie informacji (${i + 1})`,
  'Nie wskazano', 'Wykonawca', '07.12.2026, po 14:00 [?]',
]);
const markdown = [
  '### 2. Zobowiązania i zadeklarowane terminy', '',
  `| ${headers.join(' | ')} |`, '| --- | --- | --- | --- | --- |',
  ...rows.map(row => `| ${row.join(' | ')} |`), '', '### KONIEC TABELA',
].join('\r\n');

test('pasting a Markdown note preserves its headings, all 13 rows and five columns', () => {
  const html = renderPastedTable(markdown);
  assert.ok(html);
  assert.match(html, /<h3>2\. Zobowiązania i zadeklarowane terminy<\/h3>/);
  assert.match(html, /<h3>KONIEC TABELA<\/h3>/);
  assert.equal(html.match(/<table>/g).length, 1);
  assert.equal(html.match(/<tr>/g).length, 14);
  assert.deepEqual(Array.from(html.matchAll(/<th>(.*?)<\/th>/g), match => match[1]), headers);
  assert.deepEqual(Array.from(html.matchAll(/<td>(.*?)<\/td>/g), match => match[1]), rows.flat());
});

test('normal rich HTML tables use native paste, and other clipboard text remains unchanged', () => {
  assert.equal(renderPastedTable(markdown, '<table class="source"><tr><td>Test</td></tr></table>'), null);
  assert.equal(renderPastedTable('Zwykły tekst | kolejna informacja'), null);
  assert.equal(renderPastedTable('### Nagłówek\n\n- Punkt'), null);
  assert.equal(renderPastedTable('```\n| A | B |\n| --- | --- |\n| x | y |\n```'), null);
});

test('escaped pipes, empty cells and inline formatting stay within the right cells', () => {
  const html = renderPastedTable('| A | B |\n| --- | --- |\n| **A \\| B** | |');
  assert.match(html, /<td><strong>A \| B<\/strong><\/td>\s*<td><\/td>/);
});

test('raw HTML in the Markdown clipboard is escaped rather than executed', () => {
  const html = renderPastedTable('| A | B |\n| --- | --- |\n| <img src=x onerror=alert(1)> | Test |');
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img/);
});

test('tab-separated clipboard data preserves cells, embedded line breaks, tabs and quotes', () => {
  const text = '1\t"Plan ""A""\r\nEtap\tdrugi"\t\r\n2\t<Sprawdź>\tGotowe\r\n';
  assert.equal(renderPastedTable(text),
    '<table><tbody><tr><td>1</td><td>Plan &quot;A&quot;<br>Etap\tdrugi</td><td></td></tr>' +
    '<tr><td>2</td><td>&lt;Sprawdź&gt;</td><td>Gotowe</td></tr></tbody></table>');
  assert.equal(renderPastedTable(text, '<TABLE><TR><TD>Formatowany</TD></TR></TABLE>'), null);
  assert.equal(renderPastedTable('Opis\n1\tPlan\n2\tTesty'), null);
});

test('converted tables go through the editor paste pipeline, including cell selections', () => {
  const pasted = [];
  const view = {
    state: { selection: { $from: { parent: { type: { spec: {} } } } } },
    pasteHTML: html => { pasted.push(html); return true; },
  };
  const event = { clipboardData: { getData: type => type === 'text/plain' ? '1\tPlan\n2\tTesty' : '' } };
  assert.equal(pasteTextTable(view, event), true);
  assert.equal(pasted.length, 1);
  assert.match(pasted[0], /<tr><td>2<\/td><td>Testy<\/td><\/tr>/);
  assert.equal(pasteTextTable(view, { clipboardData: null }), false);
  view.state.selection.$from.parent.type.spec.code = true;
  assert.equal(pasteTextTable(view, event), false);
});

test('editor schema accepts editable table headers and cells without losing the grid on reload', () => {
  const schema = getSchema([StarterKit, ...tableExtensions]);
  const makeRow = (type, cells) => schema.nodes.tableRow.create(null, cells.map(text =>
    schema.nodes[type].create(null, schema.nodes.paragraph.create(null, schema.text(text)))));
  const table = schema.nodes.table.create(null, [makeRow('tableHeader', headers), ...rows.map(row => makeRow('tableCell', row))]);
  const document = schema.nodes.doc.create(null, table);
  const reloaded = schema.nodeFromJSON(document.toJSON());
  reloaded.check();
  assert.ok(reloaded.eq(document));
  assert.equal(TableMap.get(reloaded.firstChild).width, 5);
  assert.equal(TableMap.get(reloaded.firstChild).height, 14);
  assert.equal(reloaded.firstChild.firstChild.firstChild.type.spec.tableRole, 'header_cell');
  assert.equal(reloaded.firstChild.lastChild.lastChild.textContent, rows.at(-1).at(-1));
});
