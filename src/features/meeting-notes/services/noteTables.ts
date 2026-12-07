export interface NoteTableCell {
  row: number;
  column: number;
  rowSpan: number;
  columnSpan: number;
  header: boolean;
  text: string;
}

export interface NoteTable {
  rowCount: number;
  columnCount: number;
  cells: NoteTableCell[];
}

export type GoogleNoteBlock = { kind: 'text'; text: string } | ({ kind: 'table' } & NoteTable);

export interface AppendGoogleNoteData {
  docLink: string;
  title: string;
  participants: string[];
  blocks: GoogleNoteBlock[];
}

type HtmlTableCell = NoteTableCell & { element: Element | null };

const elements = (node: Node) => Array.from(node.childNodes).filter((child): child is Element => child.nodeType === 1);
const tag = (element: Element) => element.tagName.toUpperCase();
const blockTags = new Set(['P', 'DIV', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'TR']);

function textWithBreaks(node: Node): string {
  if (node.nodeType === 3) return node.textContent || '';
  if (node.nodeType !== 1) return '';
  const name = tag(node as Element);
  if (name === 'BR') return '\n';
  if (name === 'SCRIPT' || name === 'STYLE') return '';
  const text = Array.from(node.childNodes).map(textWithBreaks).join('');
  return blockTags.has(name) ? `${text}\n` : text;
}

export function readHtmlTable(table: Element): Omit<NoteTable, 'cells'> & { cells: HtmlTableCell[] } {
  const rows = elements(table).flatMap(child => tag(child) === 'TR' ? [child]
    : ['THEAD', 'TBODY', 'TFOOT'].includes(tag(child)) ? elements(child).filter(row => tag(row) === 'TR') : []);
  const occupied = rows.map(() => new Set<number>());
  const cells: HtmlTableCell[] = [];
  let columnCount = 0;
  const span = (cell: Element, name: string) => Math.max(1, Math.min(1000, Math.floor(Number(cell.getAttribute(name)) || 1)));

  rows.forEach((row, rowIndex) => {
    let column = 0;
    for (const element of elements(row).filter(cell => ['TD', 'TH'].includes(tag(cell)))) {
      const columnSpan = span(element, 'colspan');
      const rowSpan = Math.min(span(element, 'rowspan'), rows.length - rowIndex);
      while (Array.from({ length: columnSpan }, (_, offset) => column + offset).some(index => occupied[rowIndex].has(index))) column++;
      for (let r = rowIndex; r < rowIndex + rowSpan; r++) {
        for (let c = column; c < column + columnSpan; c++) occupied[r].add(c);
      }
      cells.push({ row: rowIndex, column, rowSpan, columnSpan, header: tag(element) === 'TH', text: textWithBreaks(element).trim(), element });
      column += columnSpan;
      columnCount = Math.max(columnCount, column);
    }
  });

  // Preserve empty cells in a ragged table, but do not duplicate merged cells.
  occupied.forEach((columns, row) => {
    for (let column = 0; column < columnCount; column++) {
      if (!columns.has(column)) cells.push({ row, column, rowSpan: 1, columnSpan: 1, header: false, text: '', element: null });
    }
  });
  cells.sort((a, b) => a.row - b.row || a.column - b.column);
  return { rowCount: rows.length, columnCount, cells };
}

export function parseGoogleNoteBlocks(html: string): GoogleNoteBlock[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const blocks: GoogleNoteBlock[] = [];
  let text = '';
  const flushText = () => {
    if (text.trim()) blocks.push({ kind: 'text', text: text.trimEnd() + '\n' });
    text = '';
  };
  const visit = (node: Node) => {
    if (node.nodeType === 1 && tag(node as Element) === 'TABLE') {
      flushText();
      const table = readHtmlTable(node as Element);
      if (table.rowCount && table.columnCount) {
        blocks.push({ kind: 'table', rowCount: table.rowCount, columnCount: table.columnCount,
          cells: table.cells.map(({ row, column, rowSpan, columnSpan, header, text }) => ({ row, column, rowSpan, columnSpan, header, text })) });
      }
    } else if (node.nodeType === 1 && ['DIV', 'BLOCKQUOTE', 'LI', 'UL', 'OL'].includes(tag(node as Element))) {
      Array.from(node.childNodes).forEach(visit);
      if (tag(node as Element) === 'LI' && !text.endsWith('\n')) text += '\n';
    } else if (node.nodeType !== 3 || node.textContent?.trim() || (text && !text.endsWith('\n'))) {
      text += textWithBreaks(node);
    }
  };
  Array.from(doc.body.childNodes).forEach(visit);
  flushText();
  return blocks;
}

export function calculateTableColumnWidths(table: NoteTable, totalWidth: number): number[] {
  const weights = Array.from({ length: table.columnCount }, () => 1);
  for (const cell of table.cells) {
    if (cell.columnSpan === 1) weights[cell.column] = Math.max(weights[cell.column], Math.sqrt(cell.text.length));
  }
  const minimumWidth = Math.min(600, Math.floor(totalWidth / table.columnCount / 2));
  const available = totalWidth - minimumWidth * table.columnCount;
  const sum = weights.reduce((a, b) => a + b, 0);
  const widths = weights.map(weight => minimumWidth + Math.floor(available * weight / sum));
  widths[widths.length - 1] += totalWidth - widths.reduce((a, b) => a + b, 0);
  return widths;
}
