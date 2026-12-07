import { Paragraph, TextRun, Table, TableRow, TableCell, WidthType, BorderStyle, HeadingLevel,
  TableLayoutType, VerticalAlign, ShadingType } from 'docx';
import type { IRunOptions } from 'docx';
import { calculateTableColumnWidths, readHtmlTable } from './noteTables.ts';

export const POLISH_WORD_LANGUAGE = { value: 'pl-PL', eastAsia: 'pl-PL', bidirectional: 'pl-PL' } as const;

const headings = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];

export function parseHtmlToDocx(html: string, tableWidth = 9072): (Paragraph | Table)[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const runs = (node: Node, options: IRunOptions): TextRun[] => {
    if (node.nodeType === 3) return [new TextRun({ ...options, text: node.textContent || '' })];
    if (node.nodeType !== 1) return [];
    const tag = (node as Element).tagName.toUpperCase();
    if (tag === 'BR') return [new TextRun({ ...options, break: 1 })];
    if (tag === 'SCRIPT' || tag === 'STYLE') return [];
    const style = { ...options };
    if (tag === 'B' || tag === 'STRONG') Object.assign(style, { bold: true });
    if (tag === 'I' || tag === 'EM') Object.assign(style, { italics: true });
    if (tag === 'U') Object.assign(style, { underline: {} });
    if (tag === 'S' || tag === 'DEL') Object.assign(style, { strike: true });
    return Array.from(node.childNodes).flatMap(child => runs(child, style));
  };
  const runOptions = (inCell: boolean, bold: boolean): IRunOptions => ({
    font: 'Calibri', size: inCell ? 20 : 24, language: POLISH_WORD_LANGUAGE, bold,
  });
  const convertTable = (element: Element, availableWidth: number): Table | null => {
    const table = readHtmlTable(element);
    if (!table.columnCount || !table.rowCount) return null;
    const columnWidths = calculateTableColumnWidths(table, availableWidth);
    const rows = Array.from({ length: table.rowCount }, (_, row) => {
      const cells = table.cells.filter(cell => cell.row === row);
      return new TableRow({
        tableHeader: row === 0 && cells.length > 0 && cells.every(cell => cell.header) ? true : undefined,
        children: cells.map(cell => {
          const width = columnWidths.slice(cell.column, cell.column + cell.columnSpan).reduce((a, b) => a + b, 0);
          const content = cell.element ? convertChildren(cell.element, true, cell.header, Math.max(1, width - 160)) : [];
          return new TableCell({
            children: content.length ? content : [new Paragraph('')],
            columnSpan: cell.columnSpan > 1 ? cell.columnSpan : undefined,
            rowSpan: cell.rowSpan > 1 ? cell.rowSpan : undefined,
            width: { size: width, type: WidthType.DXA },
            verticalAlign: VerticalAlign.TOP,
            margins: { top: 80, bottom: 80, left: 80, right: 80 },
            shading: cell.header ? { fill: 'E2E8F0', type: ShadingType.CLEAR } : undefined,
          });
        }),
      });
    });
    const border = { style: BorderStyle.SINGLE, size: 4, color: '94A3B8' };
    return new Table({ rows, columnWidths, layout: TableLayoutType.FIXED,
      width: { size: availableWidth, type: WidthType.DXA },
      borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border },
    });
  };
  const convert = (node: Node, inCell = false, bold = false, width = tableWidth): (Paragraph | Table)[] => {
    if (node.nodeType !== 1) return [];
    const element = node as Element;
    const tag = element.tagName.toUpperCase();
    const options = runOptions(inCell, bold);
    if (tag === 'TABLE') {
      const table = convertTable(element, width);
      return table ? [table] : [];
    }
    if (tag === 'P') return [new Paragraph({ children: runs(element, options), spacing: { after: inCell ? 60 : 200 } })];
    if (/^H[1-6]$/.test(tag)) {
      return [new Paragraph({ children: runs(element, { ...options, bold: true, size: inCell ? 20 : undefined }),
        heading: headings[Number(tag[1]) - 1], spacing: { before: inCell ? 80 : 300, after: inCell ? 60 : 150 } })];
    }
    if (tag === 'UL' || tag === 'OL') {
      return Array.from(element.childNodes).filter((child): child is Element => child.nodeType === 1 && (child as Element).tagName.toUpperCase() === 'LI')
        .map((li, index) => new Paragraph({ children: [new TextRun({ ...options, text: tag === 'OL' ? `${index + 1}. ` : '\u2022 ' }), ...runs(li, options)], spacing: { after: inCell ? 60 : 120 } }));
    }
    if (tag === 'SCRIPT' || tag === 'STYLE') return [];
    return convertChildren(element, inCell, bold, width);
  };
  const convertChildren = (element: Element, inCell: boolean, bold: boolean, width: number): (Paragraph | Table)[] => {
    const result: (Paragraph | Table)[] = [];
    let inline: TextRun[] = [];
    const flush = () => {
      if (inline.length) result.push(new Paragraph({ children: inline, spacing: { after: inCell ? 60 : 200 } }));
      inline = [];
    };
    for (const node of Array.from(element.childNodes)) {
      const tag = node.nodeType === 1 ? (node as Element).tagName.toUpperCase() : '';
      if (['P', 'TABLE', 'UL', 'OL', 'DIV', 'BLOCKQUOTE', 'PRE'].includes(tag) || /^H[1-6]$/.test(tag)) {
        flush();
        result.push(...convert(node, inCell, bold, width));
      } else if (node.nodeType === 1 || (node.nodeType === 3 && (inline.length || node.textContent?.trim()))) {
        inline.push(...runs(node, runOptions(inCell, bold)));
      }
    }
    flush();
    return result;
  };
  return convertChildren(doc.body, false, false, tableWidth);
}
