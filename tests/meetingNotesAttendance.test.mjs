import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser } from '@xmldom/xmldom';
import { buildAttendanceClipboard } from '../src/features/meeting-notes/services/attendanceClipboard.ts';
import { copyHtml, copyRtf } from '../src/utils/clipboard.ts';
import { renderPastedTable } from '../src/features/meeting-notes/components/tablePaste.ts';

const person = (name, company, isPresent = true) => ({
  id: name, name, company, isPresent, role: 'Kierownik', email: 'test@example.com',
});

const readBlocks = html => Array.from(new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html').documentElement.childNodes, node => ({
  tag: node.nodeName,
  text: node.nodeName === 'ul' ? Array.from(node.getElementsByTagName('li'), item => item.textContent) : node.textContent,
}));

test('attendance clipboard contains vertical lists of present names, with both headings bold', () => {
  const people = [
    person('Anna Żak', 'contractor'),
    person('Jan Kowalski', 'customer'),
    person('Nieobecny', 'customer', false),
    person('Maria Nowak', 'customer'),
    person('Nieobecna', 'contractor', false),
    person('Piotr Zieliński', 'customer'),
  ];
  const before = structuredClone(people);
  const { html, text } = buildAttendanceClipboard(people);
  assert.deepEqual(readBlocks(html), [
    { tag: 'p', text: 'Zamawiający' },
    { tag: 'ul', text: ['Jan Kowalski', 'Maria Nowak', 'Piotr Zieliński'] },
    { tag: 'p', text: 'Wykonawca' },
    { tag: 'ul', text: ['Anna Żak'] },
  ]);
  assert.equal(text, 'Zamawiający\n- Jan Kowalski\n- Maria Nowak\n- Piotr Zieliński\n\nWykonawca\n- Anna Żak');
  assert.deepEqual(Array.from(new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html').getElementsByTagName('strong'), node => node.textContent), ['Zamawiający', 'Wykonawca']);
  assert.doesNotMatch(html, /<(?:table|tr|th|td)\b/i);
  assert.doesNotMatch(html, /Kierownik|test@example.com|Nieobecn/);
  assert.deepEqual(people, before);
  // Neither representation is converted into a table by the note editor.
  assert.equal(renderPastedTable(text, html), null);
  assert.equal(renderPastedTable(text), null);
});

test('either side may be empty; unselected people do not create rows', () => {
  assert.deepEqual(readBlocks(buildAttendanceClipboard([person('Adam', 'contractor')]).html), [
    { tag: 'p', text: 'Zamawiający' }, { tag: 'p', text: 'Wykonawca' }, { tag: 'ul', text: ['Adam'] },
  ]);
  assert.deepEqual(readBlocks(buildAttendanceClipboard([person('Adam', 'customer')]).html), [
    { tag: 'p', text: 'Zamawiający' }, { tag: 'ul', text: ['Adam'] }, { tag: 'p', text: 'Wykonawca' },
  ]);
  assert.equal(buildAttendanceClipboard([person('Adam', 'customer', false)]), null);
  assert.equal(buildAttendanceClipboard([]), null);
});

test('names with HTML characters and quotes remain literal text, not markup', () => {
  const name = 'Łukasz & <Test> "A"';
  const { html, text } = buildAttendanceClipboard([person(name, 'customer')]);
  assert.doesNotMatch(html, /<Test>/);
  assert.deepEqual(readBlocks(html)[1].text, [name]);
  assert.equal(text.split('\n')[1], `- ${name}`);
});

test('desktop clipboard receives both HTML and plain text and does not rely on renderer focus', async () => {
  const data = buildAttendanceClipboard([person('Anna', 'customer')]);
  const copied = [];
  await copyHtml(data, { writeClipboardHtml: async value => { copied.push(value); return { success: true }; } }, {
    write: async () => { throw new Error('Document is not focused'); },
  });
  assert.deepEqual(copied, [data]);
  await assert.rejects(copyHtml(data, { writeClipboardHtml: async () => ({ success: false }) }, undefined), /schowka/);
  await assert.rejects(copyHtml(data, undefined, undefined), /niedostępny/);
});

test('web clipboard writes both HTML and plain text in a single item', async () => {
  const original = globalThis.ClipboardItem;
  globalThis.ClipboardItem = class { constructor(items) { this.items = items; } };
  try {
    const data = buildAttendanceClipboard([person('Anna', 'contractor')]);
    const copied = [];
    await copyHtml(data, undefined, { write: async items => { copied.push(...items); } });
    assert.equal(copied.length, 1);
    assert.equal(await copied[0].items['text/html'].text(), data.html);
    assert.equal(await copied[0].items['text/plain'].text(), data.text);
  } finally {
    if (original === undefined) delete globalThis.ClipboardItem;
    else globalThis.ClipboardItem = original;
  }
});

test('names containing line breaks or tabs remain one list item per person', () => {
  const { html, text } = buildAttendanceClipboard([person('Jan\tKowalski\r\nNowak', 'customer')]);
  assert.deepEqual(readBlocks(html)[1].text, ['Jan Kowalski Nowak']);
  assert.equal(text, 'Zamawiający\n- Jan Kowalski Nowak\n\nWykonawca');
});

test('native RTF clipboard helper does not fall back to HTML', async () => {
  const rtf = '{\\rtf1\\ansi Example}';
  const text = 'Example';
  const calls = [];
  await copyRtf({ rtf, text }, { writeClipboardRtf: async data => { calls.push(data); return { success: true }; } });
  assert.deepEqual(calls, [{ rtf, text }]);
  await assert.rejects(copyRtf({ rtf, text }, undefined), /niedostępny/);
  await assert.rejects(copyRtf({ rtf, text }, { writeClipboardRtf: async () => ({ success: false }) }), /schowka/);
});
