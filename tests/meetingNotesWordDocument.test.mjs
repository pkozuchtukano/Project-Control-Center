import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { DOMParser as XmlParser } from '@xmldom/xmldom';
import { Document, Packer, Paragraph, TextRun, Header } from 'docx';
import { importWordDocument, buildWordDocument } from '../src/features/meeting-notes/services/wordDocument.ts';
import { NoteWordFiles } from '../electron/noteWordFiles.ts';
import { mergeWordBody } from '../electron/noteWordPackage.ts';
import { NoteWordDrafts } from '../electron/noteWordDrafts.ts';

globalThis.DOMParser = class {
  parseFromString(text, type) {
    const parsed = new XmlParser().parseFromString(type === 'text/html' ? `<html><body>${text}</body></html>` : text, type);
    if (type === 'text/html') return { body: parsed.getElementsByTagName('body')[0] };
    return parsed;
  }
};

const sourceHtml = '<h2>Plan spotkania</h2><p><strong>Tekst</strong> <em>kursywa</em> <u>podkreślenie</u> <a href="https://example.com">Link</a><br/>Koniec</p><ol start="3"><li><p>Pierwszy</p></li><li><p>Drugi</p></li></ol><ul><li><p>Punkt</p></li></ul><table><tbody><tr><th colspan="2"><p>Nagłówek</p></th></tr><tr><td rowspan="2"><p>A</p></td><td><p>B</p></td></tr><tr><td><p>C</p></td></tr></tbody></table>';

test('DOCX import and export preserve editable text, marks, links, lists and merged tables', async () => {
  const bytes = await buildWordDocument(sourceHtml);
  const html = await importWordDocument(bytes);
  assert.match(html, /<h2[^>]*>.*Plan spotkania.*<\/h2>/);
  assert.match(html, /<strong>Tekst<\/strong>/);
  assert.match(html, /<em>kursywa<\/em>/);
  assert.match(html, /<u>podkreślenie<\/u>/);
  assert.match(html, /href="https:\/\/example.com"/);
  assert.match(html, /<ol start="3">/);
  assert.match(html, /<ul><li>/);
  assert.match(html, /colspan="2"/);
  assert.match(html, /rowspan="2"/);
  const edited = await buildWordDocument(html.replace('Koniec', 'Zmieniono'));
  const reopened = await importWordDocument(edited);
  assert.match(reopened, /Zmieniono/);
  assert.doesNotMatch(reopened, /Koniec/);
  assert.match(reopened, /<table>/);
});

test('unsupported structures are rejected instead of silently discarded', async () => {
  const zipDoc = await JSZip.loadAsync(await buildWordDocument('<p>Dokument</p>'));
  const xml = await zipDoc.file('word/document.xml').async('string');
  zipDoc.file('word/document.xml', xml.replace('</w:body>', '<w:sdt><w:sdtContent><w:p><w:r><w:t>Nie usuwaj</w:t></w:r></w:p></w:sdtContent></w:sdt></w:body>'));
  await assert.rejects(importWordDocument(await zipDoc.generateAsync({ type: 'uint8array' })), /nieobsługiwane/);
  const zip = new JSZip();
  zip.file('other.xml', 'bad file');
  await assert.rejects(importWordDocument(await zip.generateAsync({ type: 'uint8array' })), /prawidłowym/);
});

test('opened file is overwritten at its original path, previous bytes are backed up, and tampering is refused', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pcc-note-word-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const original = path.join(dir, 'meeting.docx');
  const initial = await buildWordDocument('<p>Before</p>');
  const edited = await buildWordDocument('<p>After</p>');
  await fs.writeFile(original, initial);
  const files = new NoteWordFiles();
  const opened = await files.open(1, original);
  assert.equal(files.canSave(2, opened.id, opened.fingerprint), false);
  await assert.rejects(files.save(2, opened.id, opened.fingerprint, edited));
  const result = await files.save(1, opened.id, opened.fingerprint, edited);
  assert.match(await importWordDocument(await fs.readFile(original)), /After/);
  assert.deepEqual(await fs.readFile(result.backupPath), Buffer.from(initial));
  assert.equal(files.canSave(1, opened.id, result.fingerprint), true);
  await fs.writeFile(original, initial);
  await assert.rejects(files.save(1, opened.id, result.fingerprint, edited), /zmieniony poza PCC/);
  assert.deepEqual(await fs.readFile(original), Buffer.from(initial));
  files.close(1, opened.id);
  assert.equal(files.canSave(1, opened.id, result.fingerprint), false);
});


test('same-file save preserves page settings, header and existing package and remaps images, list numbers and hyperlinks', async () => {
  const initial = await Packer.toBuffer(new Document({ creator: 'Piotr', sections: [{ properties: { page: { margin: { left: 1234 } } }, headers: { default: new Header({ children: [new Paragraph('Nagłówek strony')] }) }, children: [new Paragraph({ children: [new TextRun('Przed')] })] }] }));
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jIpQAAAAASUVORK5CYII=';
  const replacement = await buildWordDocument(`<p data-word-align="center"><span data-word-font="Arial" data-word-size="26" data-word-color="334455">Po edycji</span><img src="data:image/png;base64,${png}" width="20" height="30" alt="Test"/></p><ol start="4"><li><p>Lista</p></li></ol><p><a href="https://example.com">Link</a></p>`);
  const result = await mergeWordBody(initial, replacement);
  const zipBefore = await JSZip.loadAsync(initial);
  const zipAfter = await JSZip.loadAsync(result);
  const header = Object.keys(zipBefore.files).find(name => /^word\/header\d+\.xml$/.test(name));
  assert.ok(header);
  assert.equal(await zipAfter.file(header).async('string'), await zipBefore.file(header).async('string'));
  const xml = await zipAfter.file('word/document.xml').async('string');
  assert.match(xml, /w:left="1234"/);
  assert.match(xml, /w:headerReference/);
  assert.match(xml, /Po edycji/);
  const reopened = await importWordDocument(result);
  assert.match(reopened, /data-word-align="center"/);
  assert.match(reopened, /data-word-font="Arial"/);
  assert.match(reopened, /data-word-size="26"/);
  assert.match(reopened, /data-word-color="334455"/);
  assert.match(reopened, /<img src="data:image\/png;base64,/);
  assert.match(reopened, /width="20" height="30"/);
  assert.match(reopened, /<ol start="4">/);
  assert.match(reopened, /href="https:\/\/example.com"/);
  assert.match(await zipAfter.file('docProps/core.xml').async('string'), /Piotr/);
  const again = await mergeWordBody(result, await buildWordDocument(reopened.replace('Po edycji', 'Kolejna edycja')));
  const openedAgain = await importWordDocument(again);
  assert.match(openedAgain, /Kolejna edycja/);
  assert.match(openedAgain, /<img src="data:image\/png;base64,/);
  assert.match(openedAgain, /<ol start="4">/);
});


test('nested ordered and bullet lists remain nested after reopening', async () => {
  const html = '<ol><li><p>Parent</p><ul><li><p>Child</p><ol start="2"><li><p>Grandchild</p></li></ol></li></ul></li><li><p>Sibling</p></li></ol>';
  const reopened = await importWordDocument(await buildWordDocument(html));
  assert.match(reopened.replace(/ data-word-style="ListParagraph"/g, ''), /<ol start="1"><li><p>Parent<\/p><ul><li><p>Child<\/p><ol start="2"><li><p>Grandchild<\/p><\/li><\/ol><\/li><\/ul><\/li><li><p>Sibling<\/p><\/li><\/ol>/);
});

test('Word drafts are independent per project, queued locally and can be discarded without changing a Word file', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'pcc-note-draft-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const drafts = new NoteWordDrafts(directory);
  const draft = { id: 'test', filePath: 'C:/documents/meeting.docx', fingerprint: 'a'.repeat(64), content: '<p>Draft</p>', savedContent: '<p>Original</p>' };
  assert.equal(await drafts.load('project-one'), undefined);
  await Promise.all([drafts.save('project-one', draft), drafts.save('project-one', { ...draft, content: '<p>Newer</p>' }), drafts.save('project-two', draft)]);
  assert.equal((await drafts.load('project-one')).content, '<p>Newer</p>');
  assert.deepEqual(await drafts.load('project-two'), draft);
  await drafts.save('project-one', undefined);
  assert.equal(await drafts.load('project-one'), undefined);
  assert.deepEqual(await drafts.load('project-two'), draft);
});
