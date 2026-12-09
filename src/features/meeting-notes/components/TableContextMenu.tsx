import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/react';
import type { Command, Selection } from '@tiptap/pm/state';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { ArrowUp, ArrowDown, ArrowLeft, ArrowRight, Rows3, Columns3 } from 'lucide-react';
import { deleteTableColumns, deleteTableRows, type getTableSelection, insertTableColumnLeft,
  insertTableColumnRight, insertTableRowAbove, insertTableRowBelow } from './tableActions';

export interface TableContextTarget {
  x: number;
  y: number;
  doc: ProseMirrorNode;
  selection: Selection;
  table: Pick<NonNullable<ReturnType<typeof getTableSelection>>, 'rowCount' | 'columnCount' | 'canDeleteRow' | 'canDeleteColumn'>;
}

export function TableContextMenu({ editor, target, onClose }: {
  editor: Editor;
  target: TableContextTarget;
  onClose: () => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const selection = target.table;

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const { width, height } = menu.getBoundingClientRect();
    const padding = 8;
    menu.style.left = `${Math.max(padding, Math.min(target.x, window.innerWidth - width - padding))}px`;
    menu.style.top = `${Math.max(padding, Math.min(target.y, window.innerHeight - height - padding))}px`;
    menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  }, [target]);

  useEffect(() => {
    const outsideClick = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) onClose();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
      if (!editor.isDestroyed) editor.view.focus();
    };
    const scroll = (event: Event) => {
      if (!(event.target instanceof Node) || !menuRef.current?.contains(event.target)) onClose();
    };
    document.addEventListener('pointerdown', outsideClick, true);
    document.addEventListener('keydown', escape, true);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', onClose);
    window.addEventListener('blur', onClose);
    return () => {
      document.removeEventListener('pointerdown', outsideClick, true);
      document.removeEventListener('keydown', escape, true);
      window.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('blur', onClose);
    };
  }, [editor, onClose]);

  const run = (command: Command) => {
    onClose();
    // Don't apply a destructive action to a different cell if the note changed meanwhile.
    if (editor.isDestroyed || editor.state.doc !== target.doc) return;
    if (!editor.state.selection.eq(target.selection)) {
      editor.view.dispatch(editor.state.tr.setSelection(target.selection));
    }
    command(editor.state, editor.view.dispatch);
    editor.view.focus();
  };

  const groups = [
    [
      { label: 'Wstaw wiersz powyżej', action: insertTableRowAbove, enabled: true, Icon: ArrowUp },
      { label: 'Wstaw wiersz poniżej', action: insertTableRowBelow, enabled: true, Icon: ArrowDown },
      { label: selection.rowCount === 1 ? 'Usuń wiersz' : `Usuń wiersze (${selection.rowCount})`,
        action: deleteTableRows, enabled: selection.canDeleteRow, Icon: Rows3, disabledReason: 'Tabela musi mieć co najmniej jeden wiersz', destructive: true },
    ],
    [
      { label: 'Wstaw kolumnę po lewej', action: insertTableColumnLeft, enabled: true, Icon: ArrowLeft },
      { label: 'Wstaw kolumnę po prawej', action: insertTableColumnRight, enabled: true, Icon: ArrowRight },
      { label: selection.columnCount === 1 ? 'Usuń kolumnę' : `Usuń kolumny (${selection.columnCount})`,
        action: deleteTableColumns, enabled: selection.canDeleteColumn, Icon: Columns3, disabledReason: 'Tabela musi mieć co najmniej jedną kolumnę', destructive: true },
    ],
  ];

  return createPortal(
    <div ref={menuRef} role="menu" aria-label="Operacje na tabeli"
      style={{ position: 'fixed', left: target.x, top: target.y, zIndex: 90 }}
      className="w-64 max-w-[calc(100vw-16px)] max-h-[calc(100vh-16px)] overflow-y-auto rounded-xl border border-gray-200 bg-white p-1.5 text-gray-900 shadow-xl dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
      onContextMenu={event => event.preventDefault()}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) onClose(); }}
      onKeyDown={event => {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const buttons = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
        const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
          : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next]?.focus();
      }}>
      <div className="px-3 py-1.5 text-xs font-semibold text-gray-500 dark:text-gray-400">Tabela</div>
      {groups.map((group, index) => (
        <div key={index} className={index ? 'mt-1 border-t border-gray-200 pt-1 dark:border-gray-700' : ''}>
          {group.map(({ label, action, enabled, Icon, disabledReason, destructive }) => (
            <button key={label} type="button" role="menuitem" title={enabled ? label : disabledReason} disabled={!enabled}
              onClick={() => run(action)}
              className={`flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm font-medium outline-none disabled:cursor-not-allowed disabled:opacity-40 ${destructive
                ? 'text-red-600 hover:bg-red-50 focus:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/30 dark:focus:bg-red-900/30'
                : 'hover:bg-gray-100 focus:bg-gray-100 dark:hover:bg-gray-800 dark:focus:bg-gray-800'}`}>
              <Icon size={16} />{label}
            </button>
          ))}
        </div>
      ))}
    </div>, document.body,
  );
}
