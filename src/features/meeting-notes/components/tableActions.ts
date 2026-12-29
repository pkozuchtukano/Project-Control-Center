import type { Command, EditorState, Transaction } from '@tiptap/pm/state';
import { Selection } from '@tiptap/pm/state';
import type { Mark, Node as ProseMirrorNode } from '@tiptap/pm/model';
import { addColumnAfter, addColumnBefore, addRowAfter, addRowBefore, CellSelection, cellAround, deleteColumn, deleteRow, isInTable, selectedRect, TableMap } from '@tiptap/pm/tables';

/** Target the clicked cell rather than the previously active caret. Keep a selected rectangle
 * when the right click is inside it, so operations on multiple cells still work. */
export function getTableContextSelection(state: EditorState, cellContentPos: number): Selection | null {
  if (cellContentPos < 0 || cellContentPos > state.doc.content.size) return null;
  const cell = cellAround(state.doc.resolve(cellContentPos));
  if (!cell) return null;
  if (state.selection instanceof CellSelection) {
    let clickedInsideSelection = false;
    state.selection.forEachCell((_node, pos) => { if (pos === cell.pos) clickedInsideSelection = true; });
    if (clickedInsideSelection) return state.selection;
  }
  const caret = Selection.near(state.doc.resolve(cell.pos + 1), 1);
  // In a cell containing a nested table, never accidentally target that nested table.
  return cellAround(caret.$head)?.pos === cell.pos ? caret : CellSelection.create(state.doc, cell.pos);
}

export function getTableSelection(state: EditorState) {
  if (!isInTable(state)) return null;

  const rect = selectedRect(state);
  // Do not offer destructive table actions for a selection spanning other content.
  if (state.selection.from < rect.tableStart || state.selection.to > rect.tableStart + rect.table.content.size) return null;

  return {
    ...rect,
    rowCount: rect.bottom - rect.top,
    columnCount: rect.right - rect.left,
    canDeleteRow: rect.bottom - rect.top < rect.map.height,
    canDeleteColumn: rect.right - rect.left < rect.map.width,
  };
}

const numberingHeaders = new Set(['lp', 'liczbaporządkowa', 'liczbaporzadkowa']);
const prefixedNumberingHeaders = new Set(['nr', 'numer']);

type NumberingHeader = { row: number; column: number; prefixRequired: boolean };
const normalizedHeader = (text: string) => text.toLocaleLowerCase('pl-PL').replace(/[\s.]/g, '');

// Numbering is inferred only in explicitly labelled columns, not arbitrary task IDs.
function findNumberingHeaders(table: ProseMirrorNode, map: TableMap): NumberingHeader[] {
  const headers: NumberingHeader[] = [];
  let leadingRowsEmpty = true;
  for (let row = 0; row < map.height; row++) {
    for (let column = 0; column < map.width; column++) {
      if (headers.some(header => header.column === column)) continue;
      const position = map.map[row * map.width + column];
      const cell = table.nodeAt(position);
      if (!cell) continue;
      const rect = map.findCell(position);
      if (rect.top !== row || rect.bottom !== row + 1 || rect.right - rect.left !== 1 ||
        (!leadingRowsEmpty && cell.type.spec.tableRole !== 'header_cell')) continue;
      const text = normalizedHeader(cell.textContent);
      if (numberingHeaders.has(text) || prefixedNumberingHeaders.has(text)) {
        headers.push({ row, column, prefixRequired: prefixedNumberingHeaders.has(text) });
      }
    }
    leadingRowsEmpty &&= !table.child(row).textContent.trim();
  }
  return headers;
}

function ordinalCells(table: ProseMirrorNode, map: TableMap, header: NumberingHeader) {
  const cells: { row: number; position: number; paragraph: ProseMirrorNode; match: RegExpExecArray | null }[] = [];
  for (let row = header.row + 1; row < map.height; row++) {
    const position = map.map[row * map.width + header.column];
    const cell = table.nodeAt(position);
    if (!cell) continue;
    const rect = map.findCell(position);
    const paragraph = cell.firstChild;
    // Never renumber merged cells or structured content.
    if (rect.top !== row || rect.bottom !== row + 1 || rect.right - rect.left !== 1 ||
      cell.childCount !== 1 || !paragraph?.isTextblock ||
      Array.from({ length: paragraph.childCount }, (_, index) => paragraph.child(index)).some(node => !node.isText)) continue;
    const match = /^(\s*)([A-Za-z]?)(\d+)([.)]?)(\s*)$/.exec(paragraph.textContent);
    cells.push({ row, position, paragraph, match });
  }
  return cells;
}

function inferNumberingPrefix(cells: ReturnType<typeof ordinalCells>, prefixRequired: boolean): string | undefined {
  const matches = cells.flatMap(cell => cell.match ? [cell.match] : []);
  const prefix = matches[0]?.[2];
  // Recognize a single consistent alphabetic series (A1, A2, ...), including gaps.
  // With the more generic "Nr" header require an established sequence starting at 1,
  // to avoid changing actual reference numbers such as A108 or A501.
  if (prefix && matches.every(match => match[2] === prefix) &&
    matches.every((match, index) => Number.isSafeInteger(Number(match[3])) && Number(match[3]) > 0 &&
      (index === 0 || Number(match[3]) > Number(matches[index - 1][3]))) &&
    (!prefixRequired || Number(matches[0][3]) === 1)) return prefix;
  // Preserve the existing Lp. behavior for plain numeric ordinals only.
  return prefixRequired ? undefined : '';
}

function renumberTable(tr: Transaction, tablePos: number, originalTable: ProseMirrorNode, insertedRow?: number): void {
  const table = tr.doc.nodeAt(tablePos);
  if (table?.type.spec.tableRole !== 'table') return;

  const map = TableMap.get(table);
  const originalMap = TableMap.get(originalTable);
  const originalHeaders = findNumberingHeaders(originalTable, originalMap);
  const edits: { from: number; to: number; text: string; marks: readonly Mark[] }[] = [];

  for (const header of findNumberingHeaders(table, map)) {
    if (insertedRow !== undefined && insertedRow <= header.row) continue;
    const originalHeader = originalHeaders.find(candidate => candidate.column === header.column && candidate.prefixRequired === header.prefixRequired);
    if (!originalHeader) continue;
    // Infer the prefix before the operation: deleting the first or last numbered row
    // must not change the recognized notation of the remaining series.
    const prefix = inferNumberingPrefix(ordinalCells(originalTable, originalMap, originalHeader), header.prefixRequired);
    if (prefix === undefined) continue;

    const numberCells = ordinalCells(table, map, header).filter(cell => cell.match?.[2] === prefix ||
      (cell.row === insertedRow && cell.paragraph.content.size === 0));
    let number = 0;
    for (const cell of numberCells) {
      const { paragraph, match } = cell;
      const from = tablePos + 1 + cell.position + 2;
      const next = String(++number);
      if (match) {
        // Replace only the digits. Keep the letter, punctuation, surrounding spaces,
        // and their independent formatting exactly as they were.
        if (match[3] === next) continue;
        const offset = match[1].length + match[2].length;
        const marks = paragraph.childAfter(offset).node?.marks ?? [];
        edits.push({ from: from + offset, to: from + offset + match[3].length, text: next, marks });
      } else {
        // Fill only the newly inserted row, copying the nearest ordinal's notation.
        const reference = numberCells.reduce<typeof cell | undefined>((closest, other) =>
          other.match && (!closest || Math.abs(other.row - cell.row) < Math.abs(closest.row - cell.row)) ? other : closest, undefined);
        edits.push({ from, to: from, text: `${prefix}${next}${reference?.match?.[4] ?? '.'}`,
          marks: reference?.paragraph.firstChild?.marks ?? [] });
      }
    }
  }

  // Apply edits in descending document order, including across multiple columns.
  for (const { from, to, text, marks } of edits.sort((a, b) => b.from - a.from)) {
    tr.replaceWith(from, to, tr.doc.type.schema.text(text, marks));
  }
}

export const deleteTableRows: Command = (state, dispatch) => {
  const selection = getTableSelection(state);
  if (!selection?.canDeleteRow) return false;

  return deleteRow(state, dispatch && (tr => {
    renumberTable(tr, tr.mapping.map(selection.tableStart - 1, -1), selection.table);
    dispatch(tr.scrollIntoView());
  }));
};

export const deleteTableColumns: Command = (state, dispatch) => {
  if (!getTableSelection(state)?.canDeleteColumn) return false;
  return deleteColumn(state, dispatch && (tr => dispatch(tr.scrollIntoView())));
};

const insertRow = (side: 'before' | 'after'): Command => (state, dispatch) => {
  const selection = getTableSelection(state);
  if (!selection) return false;
  const rowIndex = side === 'before' ? selection.top : selection.bottom;
  const command = side === 'before' ? addRowBefore : addRowAfter;
  return command(state, dispatch && (tr => {
    renumberTable(tr, tr.mapping.map(selection.tableStart - 1, -1), selection.table, rowIndex);
    dispatch(tr.scrollIntoView());
  }));
};

const insertColumn = (side: 'before' | 'after'): Command => (state, dispatch) => {
  if (!getTableSelection(state)) return false;
  const command = side === 'before' ? addColumnBefore : addColumnAfter;
  return command(state, dispatch && (tr => dispatch(tr.scrollIntoView())));
};

export const insertTableRowAbove = insertRow('before');
export const insertTableRowBelow = insertRow('after');
export const insertTableColumnLeft = insertColumn('before');
export const insertTableColumnRight = insertColumn('after');
