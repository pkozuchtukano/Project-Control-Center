import MarkdownIt from 'markdown-it';
import { DOMParser } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';

const markdown = new MarkdownIt({ html: false });

// Only interpret Markdown when the clipboard actually contains a table.
// For every other paste, keep the editor's existing rich/plain text behavior.
export function renderPastedMarkdownTable(text: string, clipboardHtml = ''): string | null {
  if (!text.includes('|') || /<table[\s>]/i.test(clipboardHtml)) return null;

  const tokens = markdown.parse(text, {});
  if (!tokens.some(token => token.type === 'table_open')) return null;

  return markdown.renderer.render(tokens, markdown.options, {});
}

export function pasteMarkdownTable(view: EditorView, event: ClipboardEvent): boolean {
  const clipboard = event.clipboardData;
  if (!clipboard || view.state.selection.$from.parent.type.spec.code) return false;

  const html = renderPastedMarkdownTable(clipboard.getData('text/plain'), clipboard.getData('text/html'));
  if (!html) return false;

  const container = view.dom.ownerDocument.createElement('div');
  container.innerHTML = html;
  const slice = DOMParser.fromSchema(view.state.schema).parseSlice(container, {
    context: view.state.selection.$from,
  });
  view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste'));
  return true;
}
