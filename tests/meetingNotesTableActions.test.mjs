import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { CellSelection, TableMap, tableEditing } from '@tiptap/pm/tables';
import { history, undo, redo } from '@tiptap/pm/history';
import { tableExtensions } from '../src/features/meeting-notes/components/tableExtensions.ts';
import { deleteTableRows, deleteTableColumns, getTableContextSelection, getTableSelection,
  insertTableRowAbove, insertTableRowBelow, insertTableColumnLeft, insertTableColumnRight } from '../src/features/meeting-notes/components/tableActions.ts';

const schema = getSchema([StarterKit, ...tableExtensions]);
const paragraph = (text, bold = false) => schema.nodes.paragraph.create(null,
  text ? schema.text(text, bold ? [schema.marks.bold.create()] : []) : undefined);
const cell = (text, header = false, attrs = null, bold = false) => schema.nodes[header ? 'tableHeader' : 'tableCell'].create(attrs, paragraph(text, bold));
const row = (cells) => schema.nodes.tableRow.create(null, cells);
const makeTable = (headers, rows, boldNumbers = false) => schema.nodes.table.create(null, [
  row(headers.map(header => cell(header, true))),
  ...rows.map(values => row(values.map((value, i) => cell(value, false, null, boldNumbers && i === 0)))),
]);
const fixtures = Array.from({ length: 13 }, (_, index) => [`${index + 1}.`, `Zadanie ${index + 1}`, `Termin ${index + 1}`]);

function makeEditor(tables, selectedRow = 1, selectedColumn = 1, selectedTable = 0) {
  const doc = schema.nodes.doc.create(null, [paragraph('Przed tabelą'), ...tables.flatMap(table => [table, paragraph('Po tabeli')])]);
  let state = EditorState.create({ doc, plugins: [history(), tableEditing()] });
  const dispatch = (tr) => { state = state.applyTransaction(tr).state; };
  const tableAt = (index) => {
    const tables = [];
    state.doc.forEach((node, pos) => { if (node.type.spec.tableRole === 'table') tables.push({ node, pos }); });
    return tables[index];
  };
  const cellPos = (r, c, tableIndex = 0) => {
    const { pos, node } = tableAt(tableIndex);
    const map = TableMap.get(node);
    return pos + 1 + map.map[r * map.width + c];
  };
  const select = (r, c, tableIndex = 0) => dispatch(state.tr.setSelection(TextSelection.create(state.doc, cellPos(r, c, tableIndex) + 2)));
  const selectRange = (r1, c1, r2, c2, tableIndex = 0) => dispatch(state.tr.setSelection(CellSelection.create(state.doc,
    cellPos(r1, c1, tableIndex), cellPos(r2, c2, tableIndex))));
  const values = (tableIndex = 0) => Array.from({ length: tableAt(tableIndex).node.childCount }, (_, r) => {
    const row = tableAt(tableIndex).node.child(r);
    return Array.from({ length: row.childCount }, (_, c) => row.child(c).textContent);
  });
  select(selectedRow, selectedColumn, selectedTable);
  return { get state() { return state; }, dispatch, select, selectRange, tableAt, cellPos, values };
}

test('deleting a middle row renumbers Lp. in the same transaction, across the 9/10 boundary', () => {
  const table = makeTable(['Lp.', 'Zadanie', 'Termin'], fixtures, true);
  const editor = makeEditor([table], 4, 1);
  let dispatchCount = 0;
  assert.equal(deleteTableRows(editor.state, (tr) => { dispatchCount++; editor.dispatch(tr); }), true);
  assert.equal(dispatchCount, 1);
  assert.deepEqual(editor.values(), [['Lp.', 'Zadanie', 'Termin'], ...fixtures.filter((_, i) => i !== 3)
    .map((value, index) => [`${index + 1}.`, value[1], value[2]])]);
  const number = editor.tableAt(0).node.child(9).firstChild.firstChild.firstChild;
  assert.ok(schema.marks.bold.isInSet(number.marks));
  editor.state.doc.check();
});

test('undo and redo restore/delete the row and numbering together', () => {
  const editor = makeEditor([makeTable(['Lp.', 'Zadanie', 'Termin'], fixtures)], 2, 1);
  const original = editor.state.doc;
  assert.ok(deleteTableRows(editor.state, editor.dispatch));
  const deleted = editor.state.doc;
  assert.ok(undo(editor.state, editor.dispatch));
  assert.ok(editor.state.doc.eq(original));
  assert.ok(redo(editor.state, editor.dispatch));
  assert.ok(editor.state.doc.eq(deleted));
});

test('deleting a selection of several rows affects only the selected table', () => {
  const first = makeTable(['Lp.', 'Zadanie', 'Termin'], fixtures);
  const second = makeTable(['Zadanie', ' L.P. ', 'Termin'], fixtures.map(([lp, task, date]) => [task, lp.slice(0, -1), date]));
  const editor = makeEditor([first, second], 3, 1, 1);
  editor.selectRange(3, 0, 5, 1, 1);
  assert.equal(getTableSelection(editor.state).rowCount, 3);
  assert.ok(deleteTableRows(editor.state, editor.dispatch));
  assert.ok(editor.tableAt(0).node.eq(first));
  assert.deepEqual(editor.values(1).slice(1).map(r => r[1]), Array.from({ length: 10 }, (_, i) => `${i + 1}`));
  assert.equal(editor.values(1)[3][0], 'Zadanie 6');
});

test('recognizes the full numbering header without changing labels or identifier values', () => {
  const table = makeTable(['Liczba porządkowa', 'Opis'], [['1)', 'A'], ['2)', 'B'], ['3)', 'C'], ['RAZEM', 'Podsumowanie'], ['ID-77', 'Kod'], ['', 'Puste']]);
  const editor = makeEditor([table], 2, 1);
  assert.ok(deleteTableRows(editor.state, editor.dispatch));
  assert.deepEqual(editor.values(), [['Liczba porządkowa', 'Opis'], ['1)', 'A'], ['2)', 'C'], ['RAZEM', 'Podsumowanie'], ['ID-77', 'Kod'], ['', 'Puste']]);
});

test('a table with no Lp. header keeps its numeric identifiers unchanged', () => {
  const editor = makeEditor([makeTable(['Identyfikator', 'Opis'], [['108', 'A'], ['109', 'B'], ['115', 'C']])], 2, 1);
  assert.ok(deleteTableRows(editor.state, editor.dispatch));
  assert.deepEqual(editor.values(), [['Identyfikator', 'Opis'], ['108', 'A'], ['115', 'C']]);
});

test('deleting a column removes only that column and does not alter Lp. values', () => {
  const editor = makeEditor([makeTable(['Lp.', 'Zadanie', 'Termin'], fixtures)], 2, 1);
  assert.ok(deleteTableColumns(editor.state, editor.dispatch));
  assert.deepEqual(editor.values(), [['Lp.', 'Termin'], ...fixtures.map(([lp, , date]) => [lp, date])]);
  assert.ok(undo(editor.state, editor.dispatch));
  assert.deepEqual(editor.values(), [['Lp.', 'Zadanie', 'Termin'], ...fixtures]);
});

test('last row and column are guarded against implicit removal of the entire table', () => {
  const single = schema.nodes.table.create(null, row([cell('Jedna komórka')]));
  const editor = makeEditor([single], 0, 0);
  const original = editor.state.doc;
  assert.equal(getTableSelection(editor.state).canDeleteRow, false);
  assert.equal(getTableSelection(editor.state).canDeleteColumn, false);
  assert.equal(deleteTableRows(editor.state, editor.dispatch), false);
  assert.equal(deleteTableColumns(editor.state, editor.dispatch), false);
  assert.ok(editor.state.doc.eq(original));
  editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 2)));
  assert.equal(getTableSelection(editor.state), null);
  assert.equal(deleteTableRows(editor.state, editor.dispatch), false);
});

test('merged cells remain valid and are not mistaken for ordinal numbers', () => {
  const table = schema.nodes.table.create(null, [
    row([cell('Lp.', true), cell('Opis', true)]),
    row([cell('1.'), cell('Pierwsze')]),
    row([cell('2.'), cell('Drugie')]),
    row([cell('3.'), cell('Trzecie')]),
    row([cell('Razem', false, { colspan: 2 })]),
  ]);
  const editor = makeEditor([table], 2, 1);
  assert.ok(deleteTableRows(editor.state, editor.dispatch));
  assert.deepEqual(editor.values(), [['Lp.', 'Opis'], ['1.', 'Pierwsze'], ['2.', 'Trzecie'], ['Razem']]);
  assert.equal(editor.tableAt(0).node.lastChild.firstChild.attrs.colspan, 2);
  assert.equal(TableMap.get(editor.tableAt(0).node).problems, null);
});

test('insert above and below the selected row, fill Lp. and preserve all existing values', () => {
  for (const [command, insertedAt] of [[insertTableRowAbove, 4], [insertTableRowBelow, 5]]) {
    const editor = makeEditor([makeTable(['Lp.', 'Zadanie', 'Termin'], fixtures, true)], 4, 1);
    const original = editor.state.doc;
    let dispatchCount = 0;
    assert.ok(command(editor.state, tr => { dispatchCount++; editor.dispatch(tr); }));
    assert.equal(dispatchCount, 1);
    const data = [...fixtures];
    data.splice(insertedAt - 1, 0, ['', '', '']);
    assert.deepEqual(editor.values(), [['Lp.', 'Zadanie', 'Termin'], ...data.map(([, task, date], i) => [`${i + 1}.`, task, date])]);
    const addedNumber = editor.tableAt(0).node.child(insertedAt).firstChild.firstChild.firstChild;
    assert.ok(schema.marks.bold.isInSet(addedNumber.marks));
    const inserted = editor.state.doc;
    assert.ok(undo(editor.state, editor.dispatch));
    assert.ok(editor.state.doc.eq(original));
    assert.ok(redo(editor.state, editor.dispatch));
    assert.ok(editor.state.doc.eq(inserted));
  }
});

test('inserting the first data row into a header-only table gives it number 1', () => {
  const editor = makeEditor([makeTable(['Lp.', 'Zadanie'], [])], 0, 0);
  assert.ok(insertTableRowBelow(editor.state, editor.dispatch));
  assert.deepEqual(editor.values(), [['Lp.', 'Zadanie'], ['1.', '']]);
});

test('inserting above the header leaves a blank row; later operations still find the original header', () => {
  const editor = makeEditor([makeTable(['Lp.', 'Zadanie'], [['1', 'A'], ['2', 'B']])], 0, 1);
  assert.ok(insertTableRowAbove(editor.state, editor.dispatch));
  assert.deepEqual(editor.values(), [['', ''], ['Lp.', 'Zadanie'], ['1', 'A'], ['2', 'B']]);
  editor.select(2, 1);
  assert.ok(insertTableRowAbove(editor.state, editor.dispatch));
  assert.deepEqual(editor.values(), [['', ''], ['Lp.', 'Zadanie'], ['1', ''], ['2', 'A'], ['3', 'B']]);
  editor.select(3, 1);
  assert.ok(deleteTableRows(editor.state, editor.dispatch));
  assert.deepEqual(editor.values(), [['', ''], ['Lp.', 'Zadanie'], ['1', ''], ['2', 'B']]);
});

test('row insertion does not replace IDs or existing blank/custom ordinal cells', () => {
  const idTable = makeTable(['ID', 'Opis'], [['108', 'A'], ['501', 'B']]);
  const editor = makeEditor([idTable], 1, 1);
  assert.ok(insertTableRowBelow(editor.state, editor.dispatch));
  assert.deepEqual(editor.values(), [['ID', 'Opis'], ['108', 'A'], ['', ''], ['501', 'B']]);
  const numbered = makeEditor([makeTable(['L.p.', 'Opis'], [['1)', 'A'], ['', 'Inne'], ['2)', 'B'], ['RAZEM', 'Suma']])], 1, 1);
  assert.ok(insertTableRowBelow(numbered.state, numbered.dispatch));
  assert.deepEqual(numbered.values(), [['L.p.', 'Opis'], ['1)', 'A'], ['2)', ''], ['', 'Inne'], ['3)', 'B'], ['RAZEM', 'Suma']]);
});

test('inserting a column to the left or right preserves the remaining cells and their order', () => {
  for (const [command, insertedAt] of [[insertTableColumnLeft, 1], [insertTableColumnRight, 2]]) {
    const editor = makeEditor([makeTable(['Lp.', 'Zadanie', 'Termin'], fixtures)], 2, 1);
    const original = editor.state.doc;
    assert.ok(command(editor.state, editor.dispatch));
    assert.deepEqual(editor.values(), [['Lp.', 'Zadanie', 'Termin'], ...fixtures].map(row => {
      const next = [...row]; next.splice(insertedAt, 0, ''); return next;
    }));
    assert.equal(TableMap.get(editor.tableAt(0).node).width, 4);
    assert.ok(undo(editor.state, editor.dispatch));
    assert.ok(editor.state.doc.eq(original));
  }
});

test('numbering still works when a column is inserted before Lp.', () => {
  const editor = makeEditor([makeTable(['Lp.', 'Opis'], [['1.', 'A'], ['2.', 'B']])], 1, 0);
  assert.ok(insertTableColumnLeft(editor.state, editor.dispatch));
  editor.select(1, 2);
  assert.ok(insertTableRowBelow(editor.state, editor.dispatch));
  assert.deepEqual(editor.values(), [['', 'Lp.', 'Opis'], ['', '1.', 'A'], ['', '2.', ''], ['', '3.', 'B']]);
});

test('insertion beside multiple selected cells uses the outer edge, not an arbitrary cell', () => {
  const editor = makeEditor([makeTable(['Lp.', 'Zadanie', 'Termin'], fixtures)], 2, 1);
  editor.selectRange(2, 1, 4, 2);
  assert.ok(insertTableRowBelow(editor.state, editor.dispatch));
  assert.deepEqual(editor.values()[5], ['5.', '', '']);
  editor.selectRange(2, 1, 4, 2);
  assert.ok(insertTableColumnRight(editor.state, editor.dispatch));
  assert.deepEqual(editor.values()[0], ['Lp.', 'Zadanie', 'Termin', '']);
});

test('all four insertion commands reject selections outside a table', () => {
  const editor = makeEditor([makeTable(['Lp.', 'Opis'], [['1.', 'A']])], 1, 1);
  editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 2)));
  const original = editor.state.doc;
  for (const command of [insertTableRowAbove, insertTableRowBelow, insertTableColumnLeft, insertTableColumnRight]) {
    assert.equal(command(editor.state, editor.dispatch), false);
  }
  assert.ok(editor.state.doc.eq(original));
});

test('right-click targets the clicked cell in a different table, not the previous caret', () => {
  const first = makeTable(['Lp.', 'Opis'], [['1.', 'A'], ['2.', 'B']]);
  const second = makeTable(['Lp.', 'Opis'], [['1.', 'C'], ['2.', 'D']]);
  const editor = makeEditor([first, second], 1, 1);
  const context = getTableContextSelection(editor.state, editor.cellPos(2, 1, 1) + 1);
  assert.ok(context);
  editor.dispatch(editor.state.tr.setSelection(context));
  assert.equal(getTableSelection(editor.state).top, 2);
  assert.ok(deleteTableRows(editor.state, editor.dispatch));
  assert.ok(editor.tableAt(0).node.eq(first));
  assert.deepEqual(editor.values(1), [['Lp.', 'Opis'], ['1.', 'C']]);
});

test('right-click within a selected rectangle retains it; right-click elsewhere targets only one cell', () => {
  const editor = makeEditor([makeTable(['Lp.', 'Zadanie', 'Termin'], fixtures)], 2, 1);
  editor.selectRange(2, 0, 4, 1);
  const context = getTableContextSelection(editor.state, editor.cellPos(3, 1) + 1);
  assert.ok(context.eq(editor.state.selection));
  const different = getTableContextSelection(editor.state, editor.cellPos(7, 2) + 1);
  editor.dispatch(editor.state.tr.setSelection(different));
  const selection = getTableSelection(editor.state);
  assert.equal(selection.rowCount, 1);
  assert.equal(selection.columnCount, 1);
  assert.equal(selection.top, 7);
  assert.equal(selection.left, 2);
  assert.equal(getTableContextSelection(editor.state, 2), null);
});

test('removing A5 repairs the A1-A10 sequence in Nr, without changing descriptions or the D table', () => {
  const aRows = Array.from({ length: 10 }, (_, i) => [`A${i + 1}`, `Opis A${i + 1}`]);
  const dRows = Array.from({ length: 3 }, (_, i) => [`D${i + 1}`, `Opis D${i + 1}`]);
  const aTable = makeTable(['Nr', 'Opis'], aRows, true);
  const dTable = makeTable(['Nr', 'Opis'], dRows);
  const editor = makeEditor([aTable, dTable], 5, 1);
  const original = editor.state.doc;
  assert.ok(deleteTableRows(editor.state, editor.dispatch));
  assert.deepEqual(editor.values(0), [['Nr', 'Opis'], ...aRows.filter((_, i) => i !== 4).map(([, description], i) => [`A${i + 1}`, description])]);
  assert.ok(editor.tableAt(1).node.eq(dTable));
  assert.ok(schema.marks.bold.isInSet(editor.tableAt(0).node.child(9).firstChild.firstChild.firstChild.marks));
  assert.ok(undo(editor.state, editor.dispatch));
  assert.ok(editor.state.doc.eq(original));
  assert.ok(redo(editor.state, editor.dispatch));
  editor.select(1, 1, 1);
  assert.ok(deleteTableRows(editor.state, editor.dispatch));
  assert.deepEqual(editor.values(1), [['Nr', 'Opis'], ['D1', 'Opis D2'], ['D2', 'Opis D3']]);
  assert.deepEqual(editor.values(0).slice(1).map(r => r[0]), Array.from({ length: 9 }, (_, i) => `A${i + 1}`));
});

test('repair an existing gap and infer the letter before deleting a range of rows', () => {
  const editor = makeEditor([makeTable(['Opis', 'Nr'], [['a', 'G1'], ['b', 'G2'], ['c', 'G4'], ['d', 'G5'], ['e', 'G6']])], 1, 0);
  editor.selectRange(1, 0, 2, 1);
  assert.ok(deleteTableRows(editor.state, editor.dispatch));
  assert.deepEqual(editor.values(), [['Opis', 'Nr'], ['c', 'G1'], ['d', 'G2'], ['e', 'G3']]);
});

test('inserting a row in a prefixed number column retains the detected letter and punctuation', () => {
  const editor = makeEditor([makeTable(['Numer', 'Opis'], [['D1)', 'A'], ['D2)', 'B'], ['D3)', 'C']], true)], 2, 1);
  assert.ok(insertTableRowAbove(editor.state, editor.dispatch));
  assert.deepEqual(editor.values(), [['Numer', 'Opis'], ['D1)', 'A'], ['D2)', ''], ['D3)', 'B'], ['D4)', 'C']]);
  assert.ok(schema.marks.bold.isInSet(editor.tableAt(0).node.child(2).firstChild.firstChild.firstChild.marks));
});

test('change only digits, retaining separate formatting of the prefix and punctuation', () => {
  const marked = (letter, digits) => schema.nodes.tableCell.create(null, schema.nodes.paragraph.create(null, [
    schema.text(letter, [schema.marks.bold.create()]), schema.text(digits, [schema.marks.italic.create()]), schema.text('.')
  ]));
  const table = schema.nodes.table.create(null, [row([cell('Nr', true), cell('Opis', true)]), row([marked('A', '1'), cell('a')]), row([marked('A', '2'), cell('b')])]);
  const editor = makeEditor([table], 1, 1);
  assert.ok(deleteTableRows(editor.state, editor.dispatch));
  const ordinal = editor.tableAt(0).node.child(1).firstChild.firstChild;
  assert.equal(ordinal.textContent, 'A1.');
  assert.ok(schema.marks.bold.isInSet(ordinal.child(0).marks));
  assert.ok(schema.marks.italic.isInSet(ordinal.child(1).marks));
  assert.equal(ordinal.child(2).marks.length, 0);
});

test('multiple numbering columns are independent; ambiguous or external identifiers stay unchanged', () => {
  const editor = makeEditor([makeTable(['Nr', 'Lp.', 'ID', 'Opis'], [['A1', '1.', 'D1', 'a'], ['A2', '2.', 'D2', 'b'], ['A3', '3.', 'D3', 'c']])], 2, 3);
  assert.ok(deleteTableRows(editor.state, editor.dispatch));
  assert.deepEqual(editor.values(), [['Nr', 'Lp.', 'ID', 'Opis'], ['A1', '1.', 'D1', 'a'], ['A2', '2.', 'D3', 'c']]);
  for (const ids of [['A108', 'A109', 'A115'], ['A1', 'D2', 'A3'], ['108', '109', '115']]) {
    const other = makeEditor([makeTable(['Nr', 'Opis'], ids.map(id => [id, 'x']))], 2, 1);
    assert.ok(deleteTableRows(other.state, other.dispatch));
    assert.deepEqual(other.values().slice(1).map(r => r[0]), [ids[0], ids[2]]);
  }
});
