import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser as XmlParser } from '@xmldom/xmldom';
import JSZip from 'jszip';
import { Document, Packer } from 'docx';
import { parseHtmlToDocx } from '../src/features/meeting-notes/services/noteWordContent.ts';
import { parseGoogleNoteBlocks } from '../src/features/meeting-notes/services/noteTables.ts';
import { appendGoogleNote, buildGoogleNoteScaffold, buildGoogleTableFillRequests } from '../electron/googleNoteExport.ts';
import { renderPastedMarkdownTable } from '../src/features/meeting-notes/components/tablePaste.ts';

// The renderer has a native browser DOMParser. Wrap the existing XML DOM dependency
// for the well-formed Tiptap HTML used in these offline tests.
globalThis.DOMParser = class {
  parseFromString(html) {
    const doc = new XmlParser().parseFromString(`<html><body>${html}</body></html>`, 'text/html');
    return { body: doc.getElementsByTagName('body')[0] };
  }
};

const headers = ['Lp.', 'Zadeklarowane działanie', 'Osoba odpowiedzialna', 'Strona', 'Termin'];
const rows = Array.from({ length: 13 }, (_, i) => [`${i + 1}.`, `Przygotowanie dokumentacji i przekazanie informacji ${i + 1}`, 'Nie wskazano', 'Wykonawca', '07.12.2026, po 14:00 [?]']);
const html = renderPastedMarkdownTable([
  '### Zobowiązania i zadeklarowane terminy', '', `| ${headers.join(' | ')} |`, '| --- | --- | --- | --- | --- |',
  ...rows.map(row => `| ${row.join(' | ')} |`), '', '### KONIEC TABELA',
].join('\n'));
const blocks = parseGoogleNoteBlocks(html);
const tables = blocks.filter(block => block.kind === 'table');
const xmlDocument = async (value) => {
  const children = parseHtmlToDocx(value);
  const zip = await JSZip.loadAsync(await Packer.toBuffer(new Document({ sections: [{ children }] })));
  return new XmlParser().parseFromString(await zip.file('word/document.xml').async('string'), 'application/xml');
};
const xmlElements = (node, name) => Array.from(node.getElementsByTagName(name));
const xmlText = (node) => xmlElements(node, 'w:t').map(tag => tag.textContent).join('');

test('Word export produces an actual 14-row, five-column OOXML table with every value and both headings', async () => {
  const doc = await xmlDocument(html);
  const [table] = xmlElements(doc, 'w:tbl');
  assert.ok(table);
  assert.equal(xmlElements(doc, 'w:tbl').length, 1);
  const grid = xmlElements(table, 'w:gridCol');
  assert.equal(grid.length, 5);
  const widths = grid.map(col => Number(col.getAttribute('w:w')));
  assert.equal(widths.reduce((a, b) => a + b, 0), 9072);
  assert.ok(widths[1] > widths[0]);
  const actual = xmlElements(table, 'w:tr').map(row => xmlElements(row, 'w:tc').map(xmlText));
  assert.deepEqual(actual, [headers, ...rows]);
  assert.equal(xmlElements(table, 'w:tblHeader').length, 1);
  assert.equal(xmlElements(xmlElements(table, 'w:tr')[0], 'w:shd').length, 5);
  const body = xmlElements(doc, 'w:body')[0];
  const content = Array.from(body.childNodes).filter(node => ['w:p', 'w:tbl'].includes(node.nodeName));
  assert.deepEqual(content.map(node => node.nodeName), ['w:p', 'w:tbl', 'w:p']);
  assert.equal(xmlText(content[0]), 'Zobowiązania i zadeklarowane terminy');
  assert.equal(xmlText(content[2]), 'KONIEC TABELA');
});

const merged = '<p>Przed</p><table><tbody><tr><th colspan="2"><p>Nagłówek &amp; wynik</p></th></tr><tr><td rowspan="2"><p><strong>A</strong><br/>B</p></td><td><p></p></td></tr><tr><td><p>Zażółć</p></td></tr></tbody></table><p>Po</p>';

test('Word preserves horizontal and vertical merges, empty cells, bold text and line breaks', async () => {
  const doc = await xmlDocument(merged);
  assert.equal(xmlElements(doc, 'w:gridSpan')[0].getAttribute('w:val'), '2');
  assert.deepEqual(xmlElements(doc, 'w:vMerge').map(el => el.getAttribute('w:val')), ['restart', 'continue']);
  const [table] = xmlElements(doc, 'w:tbl');
  const actual = xmlElements(table, 'w:tr').map(row => xmlElements(row, 'w:tc').map(xmlText));
  assert.deepEqual(actual, [['Nagłówek & wynik'], ['AB', ''], ['', 'Zażółć']]);
  assert.equal(xmlElements(table, 'w:br').length, 1);
});

test('Google payload preserves the order of text, tables, headings and the complete cell grid', () => {
  assert.deepEqual(blocks.map(block => block.kind), ['text', 'table', 'text']);
  assert.equal(tables[0].rowCount, 14);
  assert.equal(tables[0].columnCount, 5);
  assert.deepEqual(tables[0].cells.map(cell => cell.text), [headers, ...rows].flat());
  assert.equal(tables[0].cells.filter(cell => cell.header).length, 5);
  assert.doesNotMatch(JSON.stringify(blocks), /<table|<td|<h3/);
  const mergedTable = parseGoogleNoteBlocks(merged)[1];
  assert.deepEqual(mergedTable.cells.map(({ row, column, rowSpan, columnSpan, text }) => ({ row, column, rowSpan, columnSpan, text })), [
    { row: 0, column: 0, rowSpan: 1, columnSpan: 2, text: 'Nagłówek & wynik' },
    { row: 1, column: 0, rowSpan: 2, columnSpan: 1, text: 'A\nB' },
    { row: 1, column: 1, rowSpan: 1, columnSpan: 1, text: '' },
    { row: 2, column: 1, rowSpan: 1, columnSpan: 1, text: 'Zażółć' },
  ]);
});

// Simulate the structural indices returned by documents.get for empty table cells.
function modelTable(start, rows, columns) {
  let index = start + 1;
  const tableRows = Array.from({ length: rows }, () => {
    index++;
    return { tableCells: Array.from({ length: columns }, () => {
      index++;
      const startIndex = index++;
      return { content: [{ startIndex, endIndex: index, paragraph: { elements: [{ startIndex, endIndex: index, textRun: { content: '\n' } }] } }] };
    }) };
  });
  return { startIndex: start, endIndex: index, table: { rows, columns, tableRows } };
}

const original = { revisionId: 'original', body: { content: [modelTable(2, 1, 1), { endIndex: 101, paragraph: {} }] } };
const existingTable = original.body.content[0];
const newTable = modelTable(500, 14, 5);
const scaffold = { revisionId: 'created', body: { content: [existingTable, newTable, { endIndex: 1001, paragraph: {} }] } };

test('Google uses separate batches and fills all 70 cells by actual model indices in descending order', async () => {
  const calls = [];
  let reads = 0;
  const docs = { documents: {
    get: async () => ({ data: reads++ === 0 ? original : scaffold }),
    batchUpdate: async ({ requestBody }) => { calls.push(requestBody); return { data: { writeControl: { requiredRevisionId: 'created' } } }; },
  } };
  assert.deepEqual(await appendGoogleNote(docs, 'doc', 'Spotkanie', ['Uczestnik'], blocks, '07.12.2026'), { success: true });
  assert.equal(reads, 2);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map(call => call.writeControl.requiredRevisionId), ['original', 'created']);
  const created = calls[0].requests.find(request => request.insertTable).insertTable;
  assert.equal(created.rows, 14);
  assert.equal(created.columns, 5);
  const insertions = calls[1].requests.filter(request => request.insertText).map(request => request.insertText);
  assert.deepEqual(insertions.map(item => item.text), [headers, ...rows].flat().reverse());
  const modelIndices = newTable.table.tableRows.flatMap(row => row.tableCells.map(cell => cell.content[0].startIndex));
  assert.deepEqual(insertions.map(item => item.location.index), modelIndices.reverse());
  assert.equal(calls[1].requests.filter(request => request.updateTableCellStyle).length, 5);
});

test('Google creates multiple tables at distinct paragraph boundaries and merges cells after inserting their text', () => {
  const second = parseGoogleNoteBlocks(merged).find(block => block.kind === 'table');
  const plan = buildGoogleNoteScaffold(100, 'Spotkanie', [], [...blocks, second], '07.12.2026');
  const inserts = plan.requests.filter(request => request.insertTable).map(request => request.insertTable);
  const text = plan.requests[0].insertText.text;
  assert.equal(inserts.length, 2);
  assert.ok(inserts[0].location.index > inserts[1].location.index);
  for (const insert of inserts) assert.equal(text[insert.location.index - 100], '\n');
  const secondModel = modelTable(800, 3, 2);
  const doc = { body: { content: [existingTable, newTable, secondModel] } };
  const requests = buildGoogleTableFillRequests(doc, 100, [tables[0], second]);
  const merges = requests.filter(request => request.mergeTableCells).map(request => request.mergeTableCells.tableRange);
  assert.deepEqual(merges.map(range => [range.tableCellLocation.tableStartLocation.index, range.rowSpan, range.columnSpan]), [[800, 1, 2], [800, 2, 1]]);
  assert.ok(requests.findIndex(request => request.mergeTableCells) > requests.findIndex(request => request.insertText));
});

test('failed Google fill rolls back only the newly appended region at the same revision', async () => {
  let reads = 0;
  const calls = [];
  const docs = { documents: {
    get: async () => ({ data: reads++ === 0 ? original : scaffold }),
    batchUpdate: async ({ requestBody }) => { calls.push(requestBody); if (calls.length === 2) throw new Error('Rejected fill');
      return { data: { writeControl: { requiredRevisionId: 'created' } } }; },
  } };
  await assert.rejects(appendGoogleNote(docs, 'doc', 'Spotkanie', [], blocks, '07.12.2026'), /Wycofano dopisaną notatkę/);
  assert.deepEqual(calls[2], { requests: [{ deleteContentRange: { range: { startIndex: 100, endIndex: 1000 } } }],
    writeControl: { requiredRevisionId: 'created' } });
});

test('Google never overwrites or rolls back concurrent document changes; no blind retry', async () => {
  let reads = 0;
  const calls = [];
  const docs = { documents: {
    get: async () => ({ data: reads++ === 0 ? original : { ...scaffold, revisionId: 'other-edit' } }),
    batchUpdate: async ({ requestBody }) => { calls.push(requestBody); return { data: { writeControl: { requiredRevisionId: 'created' } } }; },
  } };
  await assert.rejects(appendGoogleNote(docs, 'doc', 'Spotkanie', [], blocks, '07.12.2026'), /Sprawdź koniec dokumentu/);
  assert.equal(calls.length, 1);
});

test('a Google note without tables still appends text in a single batch', async () => {
  let reads = 0;
  const calls = [];
  const docs = { documents: {
    get: async () => { reads++; return { data: original }; },
    batchUpdate: async ({ requestBody }) => { calls.push(requestBody); return { data: {} }; },
  } };
  await appendGoogleNote(docs, 'doc', 'Spotkanie', [], parseGoogleNoteBlocks('<p>Test &amp; treść</p>'), '07.12.2026');
  assert.equal(reads, 1);
  assert.equal(calls.length, 1);
  assert.match(calls[0].requests[0].insertText.text, /Test & treść/);
  assert.equal(calls[0].requests.filter(request => request.insertTable).length, 0);
});
