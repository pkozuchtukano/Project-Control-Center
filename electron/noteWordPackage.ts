import JSZip from 'jszip';
import { createHash } from 'node:crypto';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CT = 'http://schemas.openxmlformats.org/package/2006/content-types';
const serializer = new XMLSerializer();
const parse = (xml: string) => new DOMParser({ errorHandler(level, message) { if (level !== 'warning') throw new Error(message); } }).parseFromString(xml, 'application/xml');
const read = async (zip: JSZip, name: string) => {
  const file = zip.file(name);
  if (!file) throw new Error(`Brak wymaganej części DOCX: ${name}`);
  return parse(await file.async('string'));
};
const all = (node: Document | Element, namespace: string, name: string) => Array.from(node.getElementsByTagNameNS(namespace, name));
const wordAttr = (node: Element, name: string) => node.getAttributeNS(W, name) || '';
const setWordAttr = (node: Element, name: string, value: string) => node.setAttributeNS(W, `w:${name}`, value);
const direct = (node: Element) => Array.from(node.childNodes).filter((child): child is Element => child.nodeType === 1);

// Keep the original ZIP, section settings, headers/footers, theme, properties and styles.
// Only the editable body is rebuilt; newly generated hyperlink and numbering references are remapped.
export async function mergeWordBody(originalBytes: Uint8Array, replacementBytes: Uint8Array): Promise<Uint8Array> {
  const original = await JSZip.loadAsync(originalBytes);
  const replacement = await JSZip.loadAsync(replacementBytes);
  const oldDoc = await read(original, 'word/document.xml');
  const newDoc = await read(replacement, 'word/document.xml');
  const oldBody = all(oldDoc, W, 'body')[0];
  const newBody = all(newDoc, W, 'body')[0];
  if (!oldBody || !newBody) throw new Error('Nieprawidłowa treść DOCX.');
  const relName = 'word/_rels/document.xml.rels';
  const types = await read(original, '[Content_Types].xml');
  const oldRels = original.file(relName) ? await read(original, relName) : parse(`<Relationships xmlns="${REL}"/>`);
  const newRels = await read(replacement, relName);
  const relIds = new Set(all(oldRels, REL, 'Relationship').map(node => node.getAttribute('Id')));
  let relCounter = 0;
  const addRelationship = (type: string, target: string, targetMode?: string) => {
    const existing = all(oldRels, REL, 'Relationship').find(rel => rel.getAttribute('Type') === type && rel.getAttribute('Target') === target && (rel.getAttribute('TargetMode') || '') === (targetMode || ''));
    if (existing?.getAttribute('Id')) return existing.getAttribute('Id')!;
    let id: string;
    do { id = `rIdPcc${++relCounter}`; } while (relIds.has(id));
    relIds.add(id);
    const rel = oldRels.createElementNS(REL, 'Relationship');
    rel.setAttribute('Id', id); rel.setAttribute('Type', type); rel.setAttribute('Target', target);
    if (targetMode) rel.setAttribute('TargetMode', targetMode);
    oldRels.documentElement!.appendChild(rel);
    return id;
  };
  const ensurePart = (name: string, kind: string) => {
    const type = `${R}/${kind}`;
    const existing = all(oldRels, REL, 'Relationship').find(rel => rel.getAttribute('Type') === type);
    if (existing && existing.getAttribute('Target') !== `${kind}.xml` && existing.getAttribute('Target') !== `/word/${kind}.xml`) throw new Error(`Niestandardowa ścieżka części DOCX: ${kind}.`);
    if (!existing) addRelationship(type, `${kind}.xml`);
    if (!all(types, CT, 'Override').some(node => node.getAttribute('PartName') === `/${name}`)) {
      const override = types.createElementNS(CT, 'Override');
      override.setAttribute('PartName', `/${name}`);
      override.setAttribute('ContentType', `application/vnd.openxmlformats-officedocument.wordprocessingml.${kind}+xml`);
      types.documentElement!.appendChild(override);
    }
  };
  const newContents = direct(newBody).filter(node => node.localName !== 'sectPr');
  const newRelIds = new Map<string, string>();
  for (const link of all(newBody, W, 'hyperlink')) {
    const id = link.getAttributeNS(R, 'id');
    if (!id) continue;
    let newId = newRelIds.get(id);
    if (!newId) {
      const rel = all(newRels, REL, 'Relationship').find(r => r.getAttribute('Id') === id);
      const target = rel?.getAttribute('Target') || '';
      if (!rel || rel.getAttribute('Type') !== `${R}/hyperlink` || rel.getAttribute('TargetMode') !== 'External' || !/^(https?:|mailto:)/i.test(target)) throw new Error('Nieobsługiwane powiązanie w zapisywanym dokumencie.');
      newId = addRelationship(`${R}/hyperlink`, target, 'External');
      newRelIds.set(id, newId);
    }
    link.setAttributeNS(R, 'r:id', newId);
  }
  // Copy embedded images from the edited body under new unique part names.
  const mediaMap = new Map<string, string>();
  let mediaIndex = 0;
  const mediaHash = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
  const existingMedia = new Map<string, string>();
  for (const name of Object.keys(original.files).filter(name => /^word\/media\/[a-z0-9_.-]+\.(png|jpe?g|gif|bmp)$/i.test(name))) {
    const data = await original.file(name)!.async('uint8array');
    existingMedia.set(mediaHash(data), name.slice('word/'.length));
  }
  for (const blip of all(newBody, '*', 'blip')) {
    const id = blip.getAttributeNS(R, 'embed');
    if (!id) throw new Error('Nieobsługiwany obraz zewnętrzny.');
    let newId = mediaMap.get(id);
    if (!newId) {
      const rel = all(newRels, REL, 'Relationship').find(r => r.getAttribute('Id') === id);
      const target = rel?.getAttribute('Target') || '';
      if (!rel || rel.getAttribute('Type') !== `${R}/image` || !/^media\/[a-z0-9_.-]+\.(png|jpe?g|gif|bmp)$/i.test(target)) throw new Error('Nieobsługiwany obraz DOCX.');
      const part = replacement.file(`word/${target}`);
      if (!part) throw new Error('Brak pliku obrazu DOCX.');
      const ext = target.split('.').pop()!.toLowerCase();
      const data = await part.async('uint8array');
      const hash = mediaHash(data);
      let newTarget = existingMedia.get(hash);
      if (!newTarget) {
        do { newTarget = `media/pcc-image-${++mediaIndex}.${ext}`; } while (original.file(`word/${newTarget}`));
        original.file(`word/${newTarget}`, data);
        existingMedia.set(hash, newTarget);
      }
      const existing = all(types, CT, 'Default').some(node => node.getAttribute('Extension')?.toLowerCase() === ext);
      if (!existing) {
        const entry = types.createElementNS(CT, 'Default');
        entry.setAttribute('Extension', ext);
        entry.setAttribute('ContentType', `image/${ext === 'jpg' || ext === 'jpeg' ? 'jpeg' : ext}`);
        types.documentElement!.insertBefore(entry, all(types, CT, 'Override')[0] || null);
      }
      newId = addRelationship(`${R}/image`, newTarget);
      mediaMap.set(id, newId);
    }
    blip.setAttributeNS(R, 'r:embed', newId);
  }
  // Drawing IDs must be unique across the retained headers/footers and edited body.
  let maxDrawingId = 0;
  for (const name of Object.keys(original.files).filter(name => /^word\/(?:document|header\d+|footer\d+)\.xml$/.test(name))) {
    const drawingDoc = await read(original, name);
    for (const node of all(drawingDoc, '*', 'docPr')) maxDrawingId = Math.max(maxDrawingId, Number(node.getAttribute('id')) || 0);
  }
  for (const node of all(newBody, '*', 'docPr')) node.setAttribute('id', String(++maxDrawingId));
  // Numbering IDs are local to the package; keep old ones (also used by headers/footers).
  const refs = all(newBody, W, 'numId');
  if (refs.length) {
    const name = 'word/numbering.xml';
    const fresh = await read(replacement, name);
    const current = original.file(name) ? await read(original, name) : parse(`<w:numbering xmlns:w="${W}"/>`);
    ensurePart(name, 'numbering');
    const next = (tag: string, id: string) => Math.max(0, ...all(current, W, tag).map(n => Number(wordAttr(n, id)) || 0)) + 1;
    let abstractId = next('abstractNum', 'abstractNumId');
    let numId = next('num', 'numId');
    const abstractMap = new Map<string, string>();
    const numberMap = new Map<string, string>();
    for (const ref of refs) {
      const previous = wordAttr(ref, 'val');
      if (previous === '0') continue;
      let updated = numberMap.get(previous);
      if (!updated) {
        const source = all(fresh, W, 'num').find(n => wordAttr(n, 'numId') === previous);
        const abstractRef = source && all(source, W, 'abstractNumId')[0];
        if (!source || !abstractRef) throw new Error('Brak definicji numeracji Word.');
        const originalAbstract = wordAttr(abstractRef, 'val');
        let updatedAbstract = abstractMap.get(originalAbstract);
        if (!updatedAbstract) {
          const definition = all(fresh, W, 'abstractNum').find(n => wordAttr(n, 'abstractNumId') === originalAbstract);
          if (!definition) throw new Error('Brak definicji listy Word.');
          updatedAbstract = String(abstractId++);
          abstractMap.set(originalAbstract, updatedAbstract);
          const cloned = current.importNode(definition, true) as Element;
          setWordAttr(cloned, 'abstractNumId', updatedAbstract);
          const firstNum = all(current, W, 'num')[0];
          current.documentElement!.insertBefore(cloned, firstNum || null);
        }
        updated = String(numId++);
        numberMap.set(previous, updated);
        const cloned = current.importNode(source, true) as Element;
        setWordAttr(cloned, 'numId', updated);
        setWordAttr(all(cloned, W, 'abstractNumId')[0], 'val', updatedAbstract);
        current.documentElement!.appendChild(cloned);
      }
      setWordAttr(ref, 'val', updated);
    }
    original.file(name, serializer.serializeToString(current));
  }
  // Existing named styles retain the user's definitions; install only absent generated styles.
  const stylesName = 'word/styles.xml';
  const freshStyles = await read(replacement, stylesName);
  ensurePart(stylesName, 'styles');
  if (original.file(stylesName)) {
    const current = await read(original, stylesName);
    const ids = new Set(all(current, W, 'style').map(style => wordAttr(style, 'styleId')));
    for (const style of all(freshStyles, W, 'style')) if (!ids.has(wordAttr(style, 'styleId'))) current.documentElement!.appendChild(current.importNode(style, true));
    original.file(stylesName, serializer.serializeToString(current));
  } else original.file(stylesName, serializer.serializeToString(freshStyles));
  const section = direct(oldBody).find(node => node.localName === 'sectPr');
  for (const node of Array.from(oldBody.childNodes)) if (node !== section) oldBody.removeChild(node);
  for (const node of newContents) oldBody.insertBefore(oldDoc.importNode(node, true), section || null);
  original.file('word/document.xml', serializer.serializeToString(oldDoc));
  original.file(relName, serializer.serializeToString(oldRels));
  original.file('[Content_Types].xml', serializer.serializeToString(types));
  return original.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
