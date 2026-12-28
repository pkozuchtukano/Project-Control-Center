import MarkdownIt from 'markdown-it';
import type { EditorView } from '@tiptap/pm/view';

const markdown = new MarkdownIt({ html: false });

function renderTabSeparatedTable(text: string): string | null {
  if (!text.includes('\t')) return null;
  const input = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  const rows: string[][] = [[]];
  // Spreadsheet clipboards quote cells containing tabs, newlines or escaped quotes.
  const cellPattern = /"((?:[^"]|"")*)"(?=[\t\n]|$)|([^\t\n]*)/y;
  for (let offset = 0; offset <= input.length;) {
    cellPattern.lastIndex = offset;
    const cell = cellPattern.exec(input)!;
    rows[rows.length - 1].push(cell[1] === undefined ? cell[2] : cell[1].replace(/""/g, '"'));
    if (cellPattern.lastIndex === input.length) break;
    if (input[cellPattern.lastIndex] === '\n') rows.push([]);
    offset = cellPattern.lastIndex + 1;
  }

  const width = rows[0].length;
  if (rows.length < 2 || width < 2 || rows.some(row => row.length !== width)) return null;
  const body = rows.map(row => {
    const cells = row.map(cell => `<td>${markdown.utils.escapeHtml(cell).replace(/\n/g, '<br>')}</td>`);
    return `<tr>${cells.join('')}</tr>`;
  });
  return `<table><tbody>${body.join('')}</tbody></table>`;
}

export function renderPastedTable(text: string, clipboardHtml = ''): string | null {
  if (/<(?:table|tr|td|th)[\s>]/i.test(clipboardHtml)) return null;
  if (text.includes('|')) {
    const tokens = markdown.parse(text, {});
    if (tokens.some(token => token.type === 'table_open')) {
      return markdown.renderer.render(tokens, markdown.options, {});
    }
  }
  return renderTabSeparatedTable(text);
}

export function pasteTextTable(view: EditorView, event: ClipboardEvent): boolean {
  const clipboard = event.clipboardData;
  if (!clipboard || view.state.selection.$from.parent.type.spec.code) return false;

  const html = renderPastedTable(clipboard.getData('text/plain'), clipboard.getData('text/html'));
  // A fresh paste event lets ProseMirror route the table through its cell-selection handler.
  return html ? view.pasteHTML(html) : false;
}
