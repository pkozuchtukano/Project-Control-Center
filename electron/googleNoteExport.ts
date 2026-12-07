import type { docs_v1 } from 'googleapis';
import type { GoogleNoteBlock, NoteTable } from '../src/features/meeting-notes/services/noteTables.ts';

type Request = docs_v1.Schema$Request;
type Document = docs_v1.Schema$Document;
type TableBlock = Extract<GoogleNoteBlock, { kind: 'table' }>;

// Docs removes these characters; remove them before calculating UTF-16 offsets.
// eslint-disable-next-line no-control-regex
const docsText = (text: string) => text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B-\u001F\uE000-\uF8FF]/g, '');
const bodyEnd = (doc: Document) => {
  const end = doc.body?.content?.at(-1)?.endIndex;
  if (end == null || end < 2) throw new Error('Nie można odczytać końca dokumentu Google.');
  return end - 1;
};

export function buildGoogleNoteScaffold(appendAt: number, title: string, participants: string[], blocks: GoogleNoteBlock[], timestamp: string) {
  const header = docsText(`\n\n------------------------------------------------\nNOTATKA: ${title}\nData: ${timestamp}\n`);
  let text = header + docsText(`Uczestnicy:\n${participants.map(participant => `- ${participant}`).join('\n')}\n\n`);
  const tables: { index: number; table: TableBlock }[] = [];
  for (const block of blocks) {
    if (block.kind === 'text') {
      text += docsText(block.text);
    } else {
      if (!text.endsWith('\n')) text += '\n';
      tables.push({ index: appendAt + text.length, table: block });
      text += '\n'; // a distinct paragraph at each table insertion point
    }
  }
  text += '\n';

  const requests: Request[] = [
    { insertText: { location: { index: appendAt }, text } },
    { updateTextStyle: { range: { startIndex: appendAt + 2, endIndex: appendAt + header.length },
      textStyle: { bold: true, fontSize: { magnitude: 14, unit: 'PT' } }, fields: 'bold,fontSize' } },
    ...[...tables].reverse().map(({ index, table }) => ({ insertTable: {
      location: { index }, rows: table.rowCount, columns: table.columnCount,
    } })),
  ];
  return { requests, tables: tables.map(({ table }) => table) };
}

/** Calculate cell insertions from the actual model returned by Google, not guessed offsets. */
export function buildGoogleTableFillRequests(doc: Document, appendAt: number, tables: NoteTable[]): Request[] {
  const inserted = (doc.body?.content || []).filter(element => element.table && (element.startIndex ?? 0) > appendAt);
  if (inserted.length !== tables.length) throw new Error('Google Docs zwrócił nieoczekiwaną liczbę tabel.');
  const requests: Request[] = [];
  for (let i = tables.length - 1; i >= 0; i--) {
    const model = inserted[i];
    const table = tables[i];
    const start = model.startIndex;
    if (start == null || model.table?.rows !== table.rowCount || model.table.columns !== table.columnCount) {
      throw new Error('Google Docs zwrócił nieoczekiwany rozmiar tabeli.');
    }

    const cells = table.cells.map(cell => {
      const paragraph = model.table?.tableRows?.[cell.row]?.tableCells?.[cell.column]?.content?.[0];
      const index = paragraph?.paragraph?.elements?.[0]?.startIndex ?? paragraph?.startIndex;
      if (!paragraph?.paragraph || index == null) throw new Error('Nie znaleziono komórki tabeli w Google Docs.');
      return { cell, index };
    }).sort((a, b) => b.index - a.index);

    // Right-to-left / bottom-to-top inserts keep every earlier cell index valid.
    for (const { cell, index } of cells) {
      const text = docsText(cell.text);
      if (text) {
        requests.push({ insertText: { location: { index }, text } });
        requests.push({ updateTextStyle: { range: { startIndex: index, endIndex: index + text.length },
          textStyle: { bold: cell.header, fontSize: { magnitude: 10, unit: 'PT' } }, fields: 'bold,fontSize' } });
      }
      if (cell.header) {
        requests.push({ updateTableCellStyle: {
          tableRange: { tableCellLocation: { tableStartLocation: { index: start }, rowIndex: cell.row, columnIndex: cell.column },
            rowSpan: cell.rowSpan, columnSpan: cell.columnSpan },
          tableCellStyle: { backgroundColor: { color: { rgbColor: { red: 0.89, green: 0.92, blue: 0.95 } } } },
          fields: 'backgroundColor',
        } });
      }
    }
    // Merge only after filling the original grid; merged cells change structural indices.
    for (const cell of table.cells.filter(cell => cell.rowSpan > 1 || cell.columnSpan > 1)) {
      requests.push({ mergeTableCells: { tableRange: {
        tableCellLocation: { tableStartLocation: { index: start }, rowIndex: cell.row, columnIndex: cell.column },
        rowSpan: cell.rowSpan, columnSpan: cell.columnSpan,
      } } });
    }
  }
  return requests;
}

export async function appendGoogleNote(docs: Pick<docs_v1.Docs, 'documents'>, documentId: string, title: string,
  participants: string[], blocks: GoogleNoteBlock[], timestamp: string) {
  const { data: original } = await docs.documents.get({ documentId });
  const appendAt = bodyEnd(original);
  if (!original.revisionId) throw new Error('Nie można odczytać rewizji dokumentu Google.');
  const { requests, tables } = buildGoogleNoteScaffold(appendAt, title, participants, blocks, timestamp);
  const created = await docs.documents.batchUpdate({ documentId, requestBody: { requests,
    writeControl: { requiredRevisionId: original.revisionId } } });
  if (!tables.length) return { success: true };

  // The Docs API requires another read/write cycle to populate newly inserted tables.
  const createdRevision = created.data.writeControl?.requiredRevisionId;
  try {
    const { data: scaffold } = await docs.documents.get({ documentId });
    if (!createdRevision || scaffold.revisionId !== createdRevision) throw new Error('Dokument zmienił się podczas synchronizacji.');
    const fill = buildGoogleTableFillRequests(scaffold, appendAt, tables);
    if (fill.length) await docs.documents.batchUpdate({ documentId, requestBody: { requests: fill,
      writeControl: { requiredRevisionId: createdRevision } } });
    return { success: true };
  } catch (error) {
    // Roll back only our own append, and only if nobody changed the document since creation.
    // A timeout can mean the second batch succeeded; in that case the revision will differ.
    let rolledBack = false;
    if (createdRevision) {
      try {
        const { data: latest } = await docs.documents.get({ documentId });
        const end = bodyEnd(latest);
        if (latest.revisionId === createdRevision && end > appendAt) {
          await docs.documents.batchUpdate({ documentId, requestBody: {
            requests: [{ deleteContentRange: { range: { startIndex: appendAt, endIndex: end } } }],
            writeControl: { requiredRevisionId: createdRevision },
          } });
          rolledBack = true;
        }
      } catch { /* Never remove data if the current revision cannot be verified. */ }
    }
    if (rolledBack) throw new Error(`Nie udało się uzupełnić tabel. Wycofano dopisaną notatkę. ${String(error)}`, { cause: error });
    throw new Error('Nie udało się potwierdzić uzupełnienia tabel. Sprawdź koniec dokumentu przed ponowieniem synchronizacji.', { cause: error });
  }
}
