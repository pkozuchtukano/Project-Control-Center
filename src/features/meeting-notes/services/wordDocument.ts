import JSZip from 'jszip';
import { Document, Packer, Paragraph } from 'docx';
import type { INumberingOptions } from 'docx';
import { parseHtmlToDocx, POLISH_WORD_LANGUAGE } from './noteWordContent.ts';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const children = (e: Element, name?: string) => Array.from(e.childNodes).filter((n): n is Element => n.nodeType === 1 && (!name || (n as Element).localName === name));
const child = (e: Element | undefined, name: string) => e && children(e, name)[0];
const attr = (e: Element | undefined, name = 'val') => e?.getAttributeNS(W, name) || e?.getAttribute(`w:${name}`) || '';
const active = (e: Element | undefined) => !!e && !['0', 'false', 'off', 'none'].includes(attr(e));

function parseXml(xml: string): DocumentNode {
  const parsed = new DOMParser().parseFromString(xml, 'application/xml');
  if (parsed.getElementsByTagName('parsererror').length) throw new Error('Uszkodzony XML dokumentu Word.');
  return parsed;
}
type DocumentNode = ReturnType<DOMParser['parseFromString']>;

// Import only content we can represent in the existing editor; never silently drop objects.
export async function importWordDocument(bytes: Uint8Array): Promise<string> {
  const zip = await JSZip.loadAsync(bytes);
  const file = zip.file('word/document.xml');
  if (!file) throw new Error('Plik nie jest prawidłowym dokumentem DOCX.');
  if (Object.keys(zip.files).some(name => name.startsWith('_xmlsignatures/'))) throw new Error('Podpisany cyfrowo dokument wymaga edycji w Microsoft Word.');
  const settings = zip.file('word/settings.xml');
  if (settings && active(Array.from(parseXml(await settings.async('string')).getElementsByTagNameNS(W, 'documentProtection')).find(el => ['1', 'true', 'on'].includes(attr(el, 'enforcement'))))) throw new Error('Dokument Word jest chroniony przed edycją.');
  const xml = parseXml(await file.async('string'));
  const body = xml.getElementsByTagNameNS(W, 'body')[0];
  if (!body) throw new Error('Brak treści dokumentu Word.');
  const unsupported = [ 'pict', 'object', 'altChunk', 'sdt', 'fldSimple', 'fldChar', 'instrText', 'footnoteReference', 'endnoteReference', 'commentRangeStart', 'commentReference', 'ins', 'del', 'moveFrom', 'moveTo', 'txbxContent', 'subDoc', 'customXml', 'oMath', 'oMathPara'];
  if (unsupported.some(tag => xml.getElementsByTagNameNS('*', tag).length) || zip.file('word/vbaProject.bin')) {
    throw new Error('Dokument zawiera elementy nieobsługiwane przez edytor PCC (np. obrazy pływające, pola, przypisy lub śledzone zmiany). Otwórz go w Microsoft Word, aby nie utracić danych.');
  }
  if (children(body, 'sectPr').length > 1 || Array.from(body.getElementsByTagNameNS(W, 'pPr')).some(p => !!child(p, 'sectPr'))) throw new Error('Dokument wielosekcyjny wymaga edycji w Microsoft Word.');
  const relsFile = zip.file('word/_rels/document.xml.rels');
  const rels = new Map<string, string>();
  const images = new Map<string, string>();
  if (relsFile) for (const rel of Array.from(parseXml(await relsFile.async('string')).getElementsByTagNameNS('*', 'Relationship'))) {
    const target = rel.getAttribute('Target') || '';
    if (rel.getAttribute('Type')?.endsWith('/hyperlink') && /^(https?:|mailto:)/i.test(target)) rels.set(rel.getAttribute('Id') || '', target);
    if (rel.getAttribute('Type')?.endsWith('/image') && (!rel.getAttribute('TargetMode') || rel.getAttribute('TargetMode') === 'Internal') && /^(?:\/word\/)?media\/[a-z0-9_.-]+$/i.test(target)) {
      const imagePath = target.startsWith('/') ? target.slice(1) : `word/${target}`;
      const ext = imagePath.split('.').pop()?.toLowerCase();
      const mime = ext === 'jpg' || ext === 'jpeg' ? 'jpeg' : ext;
      if (mime && ['png', 'jpeg', 'gif', 'bmp'].includes(mime)) {
        const image = zip.file(imagePath);
        if (image) images.set(rel.getAttribute('Id') || '', `data:image/${mime};base64,${await image.async('base64')}`);
      }
    }
  }
  const numbering = new Map<string, Map<number, { tag: string; start: number }>>();
  const numFile = zip.file('word/numbering.xml');
  if (numFile) {
    const numXml = parseXml(await numFile.async('string'));
    const abstracts = new Map(Array.from(numXml.getElementsByTagNameNS(W, 'abstractNum')).map(n => [attr(n, 'abstractNumId'), n]));
    for (const num of Array.from(numXml.getElementsByTagNameNS(W, 'num'))) {
      const abstract = abstracts.get(attr(child(num, 'abstractNumId')));
      const levels = new Map<number, { tag: string; start: number }>();
      if (abstract) for (const level of children(abstract, 'lvl')) {
        const ilvl = Number(attr(level, 'ilvl'));
        const fmt = attr(child(level, 'numFmt'));
        const override = children(num, 'lvlOverride').find(l => Number(attr(l, 'ilvl')) === ilvl);
        if (fmt === 'bullet' || fmt === 'decimal') levels.set(ilvl, { tag: fmt === 'bullet' ? 'ul' : 'ol', start: Number(attr(child(override, 'startOverride')) || attr(child(level, 'start'))) || 1 });
      }
      numbering.set(attr(num, 'numId'), levels);
    }
  }
  const run = (r: Element) => {
    const props = child(r, 'rPr');
    let result = children(r).map(el => {
      if (el.localName === 't') return esc(el.textContent || '').replace(/ {2,}/g, s => s.replace(/ /g, '\u00a0'));
      if (el.localName === 'br' || el.localName === 'cr') return '<br/>';
      if (el.localName === 'drawing') {
        const inline = el.getElementsByTagNameNS('*', 'inline')[0];
        const blip = inline?.getElementsByTagNameNS('*', 'blip')[0];
        const extent = inline?.getElementsByTagNameNS('*', 'extent')[0];
        const src = blip && images.get(blip.getAttributeNS(R, 'embed') || '');
        const width = Math.round(Number(extent?.getAttribute('cx')) / 9525);
        const height = Math.round(Number(extent?.getAttribute('cy')) / 9525);
        if (!src || !(width > 0 && height > 0 && width <= 10000 && height <= 10000) || Array.from(inline.getElementsByTagNameNS('*', 'srcRect')).some(crop => ['l', 'r', 't', 'b'].some(side => Number(crop.getAttribute(side)) !== 0))) throw new Error('Złożony obraz, grafika wektorowa lub obraz pływający wymaga edycji w Microsoft Word.');
        const alt = inline.getElementsByTagNameNS('*', 'docPr')[0]?.getAttribute('descr') || '';
        return `<img src="${src}" width="${width}" height="${height}" alt="${esc(alt)}"/>`;
      }
      if (el.localName === 'tab') return '&nbsp;&nbsp;&nbsp;&nbsp;';
      if (['rPr', 'lastRenderedPageBreak'].includes(el.localName)) return '';
      if (el.localName === 'noBreakHyphen') return '‑';
      if (el.localName === 'softHyphen') return '\u00ad';
      throw new Error(`Nieobsługiwany element tekstu Word: ${el.localName}.`);
    }).join('');
    for (const [property, tag] of [['b', 'strong'], ['i', 'em'], ['u', 'u'], ['strike', 's'], ['dstrike', 's']]) {
      if (active(child(props, property))) result = `<${tag}>${result}</${tag}>`;
    }
    const fonts = child(props, 'rFonts');
    const font = attr(fonts, 'ascii') || attr(fonts, 'hAnsi');
    const size = Number(attr(child(props, 'sz')));
    const textColor = attr(child(props, 'color'));
    const formatting = [font && /^[\p{L}\p{N} ._-]{1,100}$/u.test(font) ? ` data-word-font="${esc(font)}"` : '', size >= 2 && size <= 400 ? ` data-word-size="${size}"` : '', /^[a-f0-9]{6}$/i.test(textColor) ? ` data-word-color="${textColor}"` : ''].join('');
    if (formatting) result = `<span${formatting}>${result}</span>`;
    const highlight = attr(child(props, 'highlight'));
    const shade = attr(child(props, 'shd'), 'fill');
    const colors: Record<string, string> = { yellow: '#fde047', green: '#86efac', cyan: '#67e8f9', magenta: '#f0abfc', blue: '#93c5fd', red: '#fca5a5' };
    const color = colors[highlight] || (/^[a-f0-9]{6}$/i.test(shade) ? `#${shade}` : '');
    if (color) result = `<mark data-color="${color}">${result}</mark>`;
    return result;
  };
  const paragraph = (p: Element) => {
    const style = attr(child(child(p, 'pPr'), 'pStyle'));
    const heading = /^(?:heading|nag[łl][oó]wek)\s*([1-6])$/i.exec(style);
    const tag = heading ? `h${heading[1]}` : 'p';
    const content = children(p).map(el => {
      if (el.localName === 'r') return run(el);
      if (el.localName === 'hyperlink') {
        const href = rels.get(el.getAttributeNS(R, 'id') || '');
        if (!href) throw new Error('Nieobsługiwany odnośnik wewnętrzny dokumentu Word.');
        return `<a href="${esc(href)}">${children(el, 'r').map(run).join('')}</a>`;
      }
      if (['pPr', 'bookmarkStart', 'bookmarkEnd', 'proofErr', 'permStart', 'permEnd'].includes(el.localName)) return '';
      throw new Error(`Nieobsługiwany element akapitu Word: ${el.localName}.`);
    }).join('');
    const alignment = attr(child(child(p, 'pPr'), 'jc'));
    const align = alignment === 'both' ? 'justify' : alignment;
    return `<${tag}${style ? ` data-word-style="${esc(style)}"` : ''}${['left', 'center', 'right', 'justify'].includes(align) ? ` data-word-align="${align}"` : ''}>${content}</${tag}>`;
  };
  const table = (tbl: Element): string => {
    type Cell = { html: string; colSpan: number; rowSpan: number; header: boolean; width: number[] };
    const rows: Cell[][] = [];
    const grid = child(tbl, 'tblGrid');
    const widths = grid ? children(grid, 'gridCol').map(c => Math.max(1, Math.round(Number(attr(c, 'w')) / 15))) : [];
    let previous = new Map<number, Cell>();
    for (const tr of children(tbl, 'tr')) {
      const row: Cell[] = [];
      const current = new Map<number, Cell>();
      const props = child(tr, 'trPr');
      if (attr(child(props, 'gridBefore')) || attr(child(props, 'gridAfter'))) throw new Error('Niestandardowa siatka tabeli Word.');
      let col = 0;
      for (const tc of children(tr, 'tc')) {
        const tcProps = child(tc, 'tcPr');
        const span = Number(attr(child(tcProps, 'gridSpan'))) || 1;
        if (!Number.isInteger(span) || span < 1 || span > 100) throw new Error('Nieprawidłowe scalenie tabeli Word.');
        const merge = child(tcProps, 'vMerge');
        if (merge && attr(merge) !== 'restart') {
          const owner = previous.get(col);
          if (!owner || owner.colSpan !== span || (tc.textContent || '').trim()) throw new Error('Nieprawidłowe scalenie pionowe tabeli Word.');
          owner.rowSpan++;
          current.set(col, owner);
        } else {
          const item: Cell = { html: blocks(tc, ['tcPr']) || '<p></p>', colSpan: span, rowSpan: 1, header: active(child(props, 'tblHeader')), width: widths.slice(col, col + span) };
          row.push(item);
          if (merge) current.set(col, item);
        }
        col += span;
      }
      rows.push(row);
      previous = current;
    }
    return `<table><tbody>${rows.map(row => `<tr>${row.map(c => { const tag = c.header ? 'th' : 'td'; return `<${tag} colspan="${c.colSpan}" rowspan="${c.rowSpan}"${c.width.length === c.colSpan && c.width.every(Number.isFinite) ? ` data-colwidth="${c.width.join(',')}"` : ''}>${c.html}</${tag}>`; }).join('')}</tr>`).join('')}</tbody></table>`;
  };
  function blocks(parent: Element, ignored: string[]): string {
    let html = '';
    const lists: Array<{ id: string; tag: string; openLi: boolean }> = [];
    const popList = () => { const list = lists.pop(); if (list) html += `${list.openLi ? '</li>' : ''}</${list.tag}>`; };
    const endList = () => { while (lists.length) popList(); };
    for (const el of children(parent)) {
      if (ignored.includes(el.localName)) continue;
      if (el.localName === 'p') {
        const num = child(child(el, 'pPr'), 'numPr');
        const id = attr(child(num, 'numId'));
        if (num && id !== '0') {
          const depth = Number(attr(child(num, 'ilvl')) || 0);
          const info = numbering.get(id)?.get(depth);
          if (!info || !Number.isInteger(depth) || depth < 0 || depth > 8 || depth > lists.length) throw new Error('Nieobsługiwany format numeracji listy Word.');
          while (lists.length > depth + 1) popList();
          if (lists.length === depth + 1 && lists[depth].id !== id) popList();
          if (lists.length === depth) {
            lists.push({ id, tag: info.tag, openLi: false });
            html += `<${info.tag}${info.tag === 'ol' ? ` start="${info.start}"` : ''}>`;
          }
          const list = lists[depth];
          if (list.openLi) html += '</li>';
          html += `<li>${paragraph(el)}`;
          list.openLi = true;
        } else { endList(); html += paragraph(el); }
      } else if (el.localName === 'tbl') { endList(); html += table(el); }
      else throw new Error(`Nieobsługiwany element dokumentu Word: ${el.localName}.`);
    }
    endList();
    return html;
  }
  return blocks(body, ['sectPr']) || '<p></p>';
}

export async function buildWordDocument(html: string): Promise<Uint8Array> {
  const config: Array<INumberingOptions['config'][number]> = [];
  const children = parseHtmlToDocx(html, 9072, config);
  const doc = new Document({ numbering: { config }, styles: { default: { document: { run: { language: POLISH_WORD_LANGUAGE } } } }, sections: [{ children: children.length ? children : [new Paragraph('')] }] });
  return new Uint8Array(await (await Packer.toBlob(doc)).arrayBuffer());
}
