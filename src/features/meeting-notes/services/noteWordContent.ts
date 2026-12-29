import { Paragraph, TextRun, Table, TableRow, TableCell, WidthType, BorderStyle, HeadingLevel,
  TableLayoutType, VerticalAlign, ShadingType, ExternalHyperlink, LevelFormat, AlignmentType, ImageRun } from 'docx';
import type { IRunOptions, INumberingOptions, ParagraphChild } from 'docx';
import { calculateTableColumnWidths, readHtmlTable } from './noteTables.ts';

export const POLISH_WORD_LANGUAGE = { value: 'pl-PL', eastAsia: 'pl-PL', bidirectional: 'pl-PL' } as const;

const headings = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];

export function parseHtmlToDocx(html: string, tableWidth = 9072, numbering?: Array<INumberingOptions['config'][number]>): (Paragraph | Table)[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const runs = (node: Node, options: IRunOptions): ParagraphChild[] => {
    if (node.nodeType === 3) return [new TextRun({ ...options, text: node.textContent || '' })];
    if (node.nodeType !== 1) return [];
    const tag = (node as Element).tagName.toUpperCase();
    if (tag === 'IMG') {
      const element = node as Element;
      const source = /^data:image\/(png|jpeg|gif|bmp);base64,([a-z0-9+/=]+)$/i.exec(element.getAttribute('src') || '');
      const width = Number(element.getAttribute('width'));
      const height = Number(element.getAttribute('height'));
      if (!source || !(width > 0 && height > 0 && width <= 10000 && height <= 10000)) throw new Error('Nieobsługiwany format obrazu w dokumencie Word.');
      const type = (source[1] === 'jpeg' ? 'jpg' : source[1]) as 'jpg' | 'png' | 'gif' | 'bmp';
      const data = Uint8Array.from(atob(source[2]), char => char.charCodeAt(0));
      const alt = element.getAttribute('alt') || 'Obraz';
      return [new ImageRun({ data, type, transformation: { width, height }, altText: { title: alt, description: alt, name: alt } })];
    }
    if (tag === 'BR') return [new TextRun({ ...options, break: 1 })];
    if (tag === 'SCRIPT' || tag === 'STYLE') return [];
    const style = { ...options };
    if (tag === 'A') {
      const href = (node as Element).getAttribute('href') || '';
      if (/^(https?:|mailto:)/i.test(href)) return [new ExternalHyperlink({ link: href, children: Array.from(node.childNodes).flatMap(child => runs(child, { ...options, style: 'Hyperlink' })) })];
    }
    if (tag === 'SPAN') {
      const element = node as Element;
      const font = element.getAttribute('data-word-font');
      const size = Number(element.getAttribute('data-word-size'));
      const color = element.getAttribute('data-word-color');
      if (font && /^[\p{L}\p{N} ._-]{1,100}$/u.test(font)) Object.assign(style, { font });
      if (size >= 2 && size <= 400) Object.assign(style, { size });
      if (color && /^[a-f0-9]{6}$/i.test(color)) Object.assign(style, { color });
    }
    if (tag === 'MARK') {
      const fill = (node as Element).getAttribute('data-color')?.replace(/^#/, '');
      if (fill && /^[a-f0-9]{6}$/i.test(fill)) Object.assign(style, { shading: { type: ShadingType.CLEAR, fill } });
    }
    if (tag === 'B' || tag === 'STRONG') Object.assign(style, { bold: true });
    if (tag === 'I' || tag === 'EM') Object.assign(style, { italics: true });
    if (tag === 'U') Object.assign(style, { underline: {} });
    if (tag === 'S' || tag === 'DEL') Object.assign(style, { strike: true });
    return Array.from(node.childNodes).flatMap(child => runs(child, style));
  };
  const runOptions = (inCell: boolean, bold: boolean): IRunOptions => ({
    ...(numbering ? {} : { font: 'Calibri', size: inCell ? 20 : 24 }), language: POLISH_WORD_LANGUAGE, bold: bold || undefined,
  });
  const convertTable = (element: Element, availableWidth: number): Table | null => {
    const table = readHtmlTable(element);
    if (!table.columnCount || !table.rowCount) return null;
    const importedWidths = Array<number | undefined>(table.columnCount).fill(undefined);
    if (numbering) for (const cell of table.cells) {
      const values = cell.element?.getAttribute('data-colwidth')?.split(',').map(Number);
      if (values?.length === cell.columnSpan && values.every(value => Number.isInteger(value) && value > 0 && value <= 10000)) values.forEach((value, i) => { importedWidths[cell.column + i] = value * 15; });
    }
    const columnWidths = importedWidths.every((value): value is number => typeof value === 'number') ? importedWidths : calculateTableColumnWidths(table, availableWidth);
    const totalWidth = columnWidths.reduce((sum, width) => sum + width, 0);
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
      width: { size: totalWidth, type: WidthType.DXA },
      borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border },
    });
  };
  const convert = (node: Node, inCell = false, bold = false, width = tableWidth, listDepth = 0): (Paragraph | Table)[] => {
    if (node.nodeType !== 1) return [];
    const element = node as Element;
    const tag = element.tagName.toUpperCase();
    const options = runOptions(inCell, bold);
    if (tag === 'TABLE') {
      const table = convertTable(element, width);
      return table ? [table] : [];
    }
    const alignments = { left: AlignmentType.LEFT, center: AlignmentType.CENTER, right: AlignmentType.RIGHT, justify: AlignmentType.JUSTIFIED };
    const align = element.getAttribute('data-word-align') as keyof typeof alignments | null;
    const paragraphStyle = numbering ? element.getAttribute('data-word-style') || undefined : undefined;
    const paragraphFormat = { alignment: align ? alignments[align] : undefined, style: paragraphStyle };
    if (tag === 'P') return [new Paragraph({ children: runs(element, options), ...paragraphFormat, spacing: paragraphStyle ? undefined : { after: inCell ? 60 : 200 } })];
    if (/^H[1-6]$/.test(tag)) {
      return [new Paragraph({ children: runs(element, { ...options, bold: true, size: inCell ? 20 : undefined }),
        ...paragraphFormat, heading: paragraphStyle ? undefined : headings[Number(tag[1]) - 1], spacing: paragraphStyle ? undefined : { before: inCell ? 80 : 300, after: inCell ? 60 : 150 } })];
    }
    if (tag === 'UL' || tag === 'OL') {
      if (numbering) {
        const reference = `pcc-list-${numbering.length}`;
        const start = Number(element.getAttribute('start')) || 1;
        if (listDepth > 8) throw new Error('Word obsługuje maksymalnie dziewięć poziomów listy.');
        numbering.push({ reference, levels: Array.from({ length: listDepth + 1 }, (_, level) => ({ level, format: tag === 'OL' ? LevelFormat.DECIMAL : LevelFormat.BULLET, text: tag === 'OL' ? `%${level + 1}.` : '\u2022', start, style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } } })) });
        return Array.from(element.childNodes).filter((child): child is Element => child.nodeType === 1 && (child as Element).tagName.toUpperCase() === 'LI').flatMap(li => {
          const direct = Array.from(li.childNodes).filter(n => n.nodeType !== 1 || !['UL', 'OL'].includes((n as Element).tagName.toUpperCase()));
          const nested = Array.from(li.childNodes).filter(n => n.nodeType === 1 && ['UL', 'OL'].includes((n as Element).tagName.toUpperCase()));
          const inline = direct.flatMap((n, i) => [...(i > 0 && n.nodeType === 1 && (n as Element).tagName.toUpperCase() === 'P' ? [new TextRun({ break: 1 })] : []), ...runs(n, options)]);
          return [new Paragraph({ children: inline, numbering: { reference, level: listDepth }, spacing: { after: inCell ? 60 : 120 } }), ...nested.flatMap(n => convert(n, inCell, bold, width, listDepth + 1))];
        });
      }
      return Array.from(element.childNodes).filter((child): child is Element => child.nodeType === 1 && (child as Element).tagName.toUpperCase() === 'LI')
        .map((li, index) => new Paragraph({ children: [new TextRun({ ...options, text: tag === 'OL' ? `${index + 1}. ` : '\u2022 ' }), ...runs(li, options)], spacing: { after: inCell ? 60 : 120 } }));
    }
    if (tag === 'SCRIPT' || tag === 'STYLE') return [];
    return convertChildren(element, inCell, bold, width);
  };
  const convertChildren = (element: Element, inCell: boolean, bold: boolean, width: number): (Paragraph | Table)[] => {
    const result: (Paragraph | Table)[] = [];
    let inline: ParagraphChild[] = [];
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
