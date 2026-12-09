import type { Command, EditorState, Transaction } from '@tiptap/pm/state';
import { Selection } from '@tiptap/pm/state';
import type { Mark } from '@tiptap/pm/model';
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

function renumberTable(tr: Transaction, tablePos: number, insertedRow?: number): void {
  const table = tr.doc.nodeAt(tablePos);
  if (table?.type.spec.tableRole !== 'table') return;

  const map = TableMap.get(table);
  let header: { row: number; column: number } | undefined;
  let leadingRowsEmpty = true;
  for (let row = 0; row < map.height && !header; row++) {
    for (let column = 0; column < map.width; column++) {
      const position = map.map[row * map.width + column];
      const cell = table.nodeAt(position);
      if (!cell) continue;
      const rect = map.findCell(position);
      if (rect.top === row && rect.bottom === row + 1 && rect.right - rect.left === 1 &&
        (leadingRowsEmpty || cell.type.spec.tableRole === 'header_cell') &&
        numberingHeaders.has(cell.textContent.toLocaleLowerCase('pl-PL').replace(/[\s.]/g, ''))) {
        header = { row, column };
        break;
      }
    }
    leadingRowsEmpty &&= !table.child(row).textContent.trim();
  }
  if (!header || (insertedRow !== undefined && insertedRow <= header.row)) return;

  let number = 0;
  const numberCells: { row: number; from: number; to: number; current: string; suffix?: string; marks: readonly Mark[] }[] = [];
  const edits: { from: number; to: number; text: string; marks: readonly Mark[] }[] = [];
  for (let row = header.row + 1; row < map.height; row++) {
    const position = map.map[row * map.width + header.column];
    const cell = table.nodeAt(position);
    if (!cell) continue;
    const rect = map.findCell(position);
    const paragraph = cell.firstChild;

    // Preserve merged cells, labels/totals and non-numeric identifiers unchanged.
    if (rect.top !== row || rect.bottom !== row + 1 || rect.right - rect.left !== 1 ||
      cell.childCount !== 1 || !paragraph?.isTextblock ||
      Array.from({ length: paragraph.childCount }, (_, index) => paragraph.child(index)).some(node => !node.isText)) continue;

    const match = /^\s*\d+([.)]?)\s*$/.exec(paragraph.textContent);
    // Only fill the new row; pre-existing blank cells or custom values remain untouched.
    if (!match && !(row === insertedRow && paragraph.content.size === 0)) continue;
    const from = tablePos + 1 + position + 2; // table content + cell opening + textblock opening
    numberCells.push({ row, from, to: from + paragraph.content.size, current: paragraph.textContent,
      suffix: match?.[1], marks: paragraph.firstChild?.marks ?? [] });
  }

  for (const cell of numberCells) {
    // Match the closest existing ordinal's notation/format when numbering a new cell.
    const reference = cell.suffix === undefined ? numberCells.reduce<typeof cell | undefined>((closest, other) =>
      other.suffix !== undefined && (!closest || Math.abs(other.row - cell.row) < Math.abs(closest.row - cell.row)) ? other : closest, undefined) : undefined;
    const next = `${++number}${cell.suffix ?? reference?.suffix ?? '.'}`;
    if (next !== cell.current) edits.push({ from: cell.from, to: cell.to, text: next, marks: reference?.marks ?? cell.marks });
  }

  // Apply from the end so earlier cell offsets remain valid even when 10. becomes 9.
  for (const { from, to, text, marks } of edits.reverse()) {
    tr.replaceWith(from, to, tr.doc.type.schema.text(text, marks));
  }
}

export const deleteTableRows: Command = (state, dispatch) => {
  const selection = getTableSelection(state);
  if (!selection?.canDeleteRow) return false;

  return deleteRow(state, dispatch && (tr => {
    renumberTable(tr, tr.mapping.map(selection.tableStart - 1, -1));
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
    renumberTable(tr, tr.mapping.map(selection.tableStart - 1, -1), rowIndex);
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
