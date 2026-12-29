import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyPlainText } from '../src/utils/clipboard.ts';

test('meeting template copying prefers the native clipboard even when the renderer is not focused', async () => {
  const text = 'Dzień dobry,\n\nNotatka ze spotkania 09.12.2026.\nPozdrawiam';
  const copied = [];
  let browserCalls = 0;
  await copyPlainText(text, {
    writeClipboardText: async value => { copied.push(value); return { success: true }; },
  }, {
    writeText: async () => { browserCalls++; throw new Error('Document is not focused'); },
  });
  assert.deepEqual(copied, [text]);
  assert.equal(browserCalls, 0);
});

test('native clipboard copies email fields exactly, as plain text', async () => {
  const fields = ['osoba@example.com', '', 'Zażółć gęślą jaźń & <test>', '  Pierwszy wiersz\r\nDrugi wiersz\n'];
  const copied = [];
  const native = { writeClipboardText: async value => { copied.push(value); return { success: true }; } };
  for (const field of fields) await copyPlainText(field, native, undefined);
  assert.deepEqual(copied, fields);
});

test('a browser-only session can still use the web clipboard', async () => {
  const copied = [];
  await copyPlainText('Temat spotkania', undefined, { writeText: async value => { copied.push(value); } });
  assert.deepEqual(copied, ['Temat spotkania']);
});

test('template variable values are copied literally, including formatted dates and times', async () => {
  const values = ['22.12.2026', '13:30', '05.01.2027', '  {{data}}  '];
  const nativeCopies = [];
  const browserCopies = [];
  for (const value of values) {
    await copyPlainText(value, { writeClipboardText: async text => { nativeCopies.push(text); return { success: true }; } }, undefined);
    await copyPlainText(value, undefined, { writeText: async text => { browserCopies.push(text); } });
  }
  assert.deepEqual(nativeCopies, values);
  assert.deepEqual(browserCopies, values);
});

test('a failed native clipboard write is not reported as successful', async () => {
  let browserCalls = 0;
  const browser = { writeText: async () => { browserCalls++; } };
  await assert.rejects(copyPlainText('Test', { writeClipboardText: async () => ({ success: false }) }, browser), /schowka/);
  await assert.rejects(copyPlainText('Test', { writeClipboardText: async () => { throw new Error('Clipboard locked'); } }, browser), /Clipboard locked/);
  assert.equal(browserCalls, 0);
});

test('missing or inaccessible browser clipboard propagates an error for visible feedback', async () => {
  await assert.rejects(copyPlainText('Test', undefined, undefined), /niedostępny/);
  await assert.rejects(copyPlainText('Test', undefined, { writeText: async () => { throw new Error('Document is not focused'); } }), /Document is not focused/);
});
