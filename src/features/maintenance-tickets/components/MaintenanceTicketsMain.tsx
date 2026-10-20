import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { format } from 'date-fns';
import { Edit2, ExternalLink, Loader2, Plus, Trash2, X } from 'lucide-react';
import type { MaintenanceTicket, Project } from '../../../types';
import { getMaintenanceTicketError, TICKET_CATEGORIES, TICKET_TYPES } from '../utils/ticketUtils';

const inputClass = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:border-gray-600 dark:bg-gray-900 dark:text-white dark:focus:ring-indigo-900';
const labelClass = 'flex flex-col gap-1.5 text-sm font-medium text-gray-700 dark:text-gray-300';
const cellClass = 'px-4 py-3 align-top';

const createTicket = (projectId: string): MaintenanceTicket => ({
  id: crypto.randomUUID(),
  projectId,
  reportedAt: format(new Date(), "yyyy-MM-dd'T'HH:mm"),
  portalUrl: '',
  confirmedAt: '',
  resolvedOn: '',
  problem: '',
  solution: '',
  type: 'B\u0142\u0105d',
  category: 'Zwyk\u0142y',
  isSettled: false,
  createdAt: '',
  updatedAt: '',
});

const displayDate = (value: string) => value
  ? format(new Date(value), value.includes('T') ? 'dd.MM.yyyy HH:mm' : 'dd.MM.yyyy')
  : '\u2014';

const TicketModal = ({ ticket, isNew, isSaving, error, onClose, onSave }: {
  ticket: MaintenanceTicket;
  isNew: boolean;
  isSaving: boolean;
  error: string;
  onClose: () => void;
  onSave: (ticket: MaintenanceTicket) => Promise<void>;
}) => {
  const [draft, setDraft] = useState(ticket);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  const update = <K extends keyof MaintenanceTicket>(field: K, value: MaintenanceTicket[K]) => {
    setDraft(current => ({ ...current, [field]: value }));
  };

  return createPortal(
    <dialog
      ref={dialogRef}
      aria-labelledby="maintenance-ticket-title"
      onCancel={event => { event.preventDefault(); if (!isSaving) onClose(); }}
      className="fixed inset-0 m-auto max-h-[90vh] w-[calc(100%_-_2rem)] max-w-3xl overflow-y-auto rounded-2xl border border-gray-200 bg-white p-0 text-gray-900 shadow-2xl backdrop:bg-black/50 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
    >
      <div className="flex items-center justify-between border-b border-gray-200 px-6 py-4 dark:border-gray-700">
        <h3 id="maintenance-ticket-title" className="text-lg font-bold">{isNew ? 'Nowe zg\u0142oszenie' : 'Edytuj zg\u0142oszenie'}</h3>
        <button type="button" onClick={onClose} disabled={isSaving} aria-label="Zamknij" className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 disabled:opacity-50 dark:hover:bg-gray-700">
          <X size={20} />
        </button>
      </div>
      <form onSubmit={event => { event.preventDefault(); void onSave(draft); }} className="p-6">
        <fieldset disabled={isSaving} className="space-y-4 disabled:opacity-60">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className={labelClass}>
              {'Data i godzina zg\u0142oszenia *'}
              <input autoFocus type="datetime-local" required value={draft.reportedAt} onChange={event => update('reportedAt', event.target.value)} className={inputClass} />
            </label>
            <label className={labelClass}>
              {'Data i godzina potwierdzenia przyj\u0119cia'}
              <input type="datetime-local" min={draft.reportedAt} value={draft.confirmedAt} onChange={event => update('confirmedAt', event.target.value)} className={inputClass} />
            </label>
            <div className={labelClass}>
              <label htmlFor="maintenance-ticket-resolved">Data i godzina realizacji</label>
              <input id="maintenance-ticket-resolved" type="datetime-local" min={draft.reportedAt} value={draft.resolvedOn.length === 10 ? '' : draft.resolvedOn} onChange={event => update('resolvedOn', event.target.value)} className={inputClass} />
              {draft.resolvedOn.length === 10 && (
                <div className="text-xs font-normal text-gray-500 dark:text-gray-400">
                  {'Zapisana data: '}{displayDate(draft.resolvedOn)}{'. Uzupe\u0142nij dat\u0119 i godzin\u0119 lub '}
                  <button type="button" onClick={() => update('resolvedOn', '')} className="underline">{'wyczy\u015b\u0107'}</button>.
                </div>
              )}
            </div>
            <label className={labelClass}>
              {'URL portalu zg\u0142oszeniowego'}
              <input type="url" placeholder="https://..." value={draft.portalUrl} onChange={event => update('portalUrl', event.target.value)} className={inputClass} />
            </label>
          </div>
          <label className={labelClass}>
            Opis problemu *
            <textarea required rows={4} value={draft.problem} onChange={event => update('problem', event.target.value)} className={inputClass} />
          </label>
          <label className={labelClass}>
            {'Spos\u00f3b rozwi\u0105zania'}
            <textarea rows={4} value={draft.solution} onChange={event => update('solution', event.target.value)} className={inputClass} />
          </label>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className={labelClass}>
              Typ
              <select value={draft.type} onChange={event => update('type', event.target.value as MaintenanceTicket['type'])} className={inputClass}>
                {TICKET_TYPES.map(type => <option key={type} value={type}>{type}</option>)}
              </select>
            </label>
            <label className={labelClass}>
              Kategoria
              <select value={draft.category} onChange={event => update('category', event.target.value as MaintenanceTicket['category'])} className={inputClass}>
                {TICKET_CATEGORIES.map(category => <option key={category} value={category}>{category}</option>)}
              </select>
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={draft.isSettled} onChange={event => update('isSettled', event.target.checked)} className="h-4 w-4 accent-indigo-600" />
            Rozliczony
          </label>
          {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/30 dark:text-red-300">{error}</p>}
          <div className="flex justify-end gap-3 border-t border-gray-200 pt-4 dark:border-gray-700">
            <button type="button" onClick={onClose} className="rounded-lg border border-gray-300 px-4 py-2 text-sm dark:border-gray-600">Anuluj</button>
            <button type="submit" className="flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700">
              {isSaving && <Loader2 size={16} className="animate-spin" />}
              {isSaving ? 'Zapisywanie...' : 'Zapisz'}
            </button>
          </div>
        </fieldset>
      </form>
    </dialog>,
    document.body,
  );
};

export const MaintenanceTicketsMain = ({ project }: { project: Project }) => {
  const [tickets, setTickets] = useState<MaintenanceTicket[]>([]);
  const [editor, setEditor] = useState<MaintenanceTicket | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const pendingRef = useRef(false);

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    setError('');
    const load = async () => {
      try {
        if (!window.electron) throw new Error('Rejestr jest dost\u0119pny w aplikacji komputerowej.');
        const saved = await window.electron.getMaintenanceTickets(project.id);
        if (active) setTickets(saved);
      } catch (cause) {
        console.error('Maintenance tickets load failed:', cause);
        if (active) setError(window.electron
          ? 'Nie uda\u0142o si\u0119 wczyta\u0107 zg\u0142osze\u0144. Spr\u00f3buj ponownie.'
          : 'Rejestr jest dost\u0119pny w aplikacji komputerowej.');
      } finally {
        if (active) setIsLoading(false);
      }
    };
    void load();
    return () => { active = false; };
  }, [project.id, reload]);

  const saveTicket = async (ticket: MaintenanceTicket, closeEditor = false) => {
    if (pendingRef.current) return;
    const validationError = getMaintenanceTicketError(ticket);
    if (validationError) { setError(validationError); return; }
    pendingRef.current = true;
    setIsSaving(true);
    setError('');
    try {
      if (!window.electron) throw new Error('Brak po\u0142\u0105czenia z baz\u0105 danych.');
      const result = await window.electron.saveMaintenanceTicket(ticket);
      if (!result.success) throw new Error('Nie uda\u0142o si\u0119 zapisa\u0107 zg\u0142oszenia.');
      setTickets(current => [...current.filter(item => item.id !== ticket.id), result.ticket]);
      if (closeEditor) setEditor(null);
    } catch (cause) {
      console.error('Maintenance ticket save failed:', cause);
      setError('Nie uda\u0142o si\u0119 zapisa\u0107 zg\u0142oszenia. Spr\u00f3buj ponownie.');
    } finally {
      pendingRef.current = false;
      setIsSaving(false);
    }
  };

  const deleteTicket = async (ticket: MaintenanceTicket) => {
    if (pendingRef.current || !window.confirm(`Usun\u0105\u0107 zg\u0142oszenie: ${ticket.problem}?`)) return;
    pendingRef.current = true;
    setIsSaving(true);
    setError('');
    try {
      if (!window.electron) throw new Error('Brak po\u0142\u0105czenia z baz\u0105 danych.');
      const result = await window.electron.deleteMaintenanceTicket({ id: ticket.id, projectId: project.id });
      if (!result.success) throw new Error('Nie uda\u0142o si\u0119 usun\u0105\u0107 zg\u0142oszenia.');
      setTickets(current => current.filter(item => item.id !== ticket.id));
    } catch (cause) {
      console.error('Maintenance ticket delete failed:', cause);
      setError('Nie uda\u0142o si\u0119 usun\u0105\u0107 zg\u0142oszenia. Spr\u00f3buj ponownie.');
    } finally {
      pendingRef.current = false;
      setIsSaving(false);
    }
  };

  const openPortal = async (url: string) => {
    try {
      await window.electron?.openExternal(url);
    } catch {
      setError('Nie uda\u0142o si\u0119 otworzy\u0107 portalu.');
    }
  };

  const sortedTickets = [...tickets].sort((a, b) => b.reportedAt.localeCompare(a.reportedAt) || b.id.localeCompare(a.id));

  return (
    <section className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-bold">{'Rejestr zg\u0142osze\u0144'}</h3>
        <button
          type="button"
          disabled={isLoading || isSaving}
          onClick={() => { setError(''); setEditor(createTicket(project.id)); }}
          className="flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
        >
          <Plus size={16} /> {'Dodaj zg\u0142oszenie'}
        </button>
      </div>
      {error && !editor && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/30 dark:text-red-300">
          <span>{error}</span>
          <button type="button" disabled={isLoading || isSaving} onClick={() => setReload(value => value + 1)} className="font-semibold underline disabled:opacity-50">{'Wczytaj ponownie'}</button>
        </div>
      )}
      {isLoading ? (
        <div role="status" className="flex items-center justify-center gap-2 p-10 text-sm text-gray-500 dark:text-gray-400">
          <Loader2 size={20} className="animate-spin" /> {'Wczytywanie zg\u0142osze\u0144...'}
        </div>
      ) : tickets.length === 0 ? (
        !error && <div className="pcc-card py-12 text-center text-sm text-gray-500 dark:text-gray-400">{'Brak zg\u0142osze\u0144 w tym projekcie.'}</div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-900">
          <table className="w-full min-w-[1500px] text-left text-sm">
            <caption className="sr-only">{'Rejestr zg\u0142osze\u0144 projektu '}{project.code}</caption>
            <thead className="bg-gray-50 text-xs text-gray-500 dark:bg-gray-800 dark:text-gray-400">
              <tr>
                {['Data i godzina zg\u0142oszenia', 'URL portalu zg\u0142oszeniowego', 'Data i godzina potwierdzenia przyj\u0119cia', 'Data i godzina realizacji', 'Opis problemu', 'Spos\u00f3b rozwi\u0105zania', 'Typ', 'Kategoria', 'Rozliczony', 'Akcje'].map(label => <th key={label} scope="col" className="px-4 py-3 font-semibold">{label}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
              {sortedTickets.map(ticket => (
                <tr key={ticket.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/50">
                  <td className={`${cellClass} whitespace-nowrap`}>{displayDate(ticket.reportedAt)}</td>
                  <td className={cellClass}>
                    {ticket.portalUrl ? (
                      <a href={ticket.portalUrl} onClick={event => { event.preventDefault(); void openPortal(ticket.portalUrl); }} className="inline-flex max-w-52 items-start gap-1 text-indigo-600 hover:underline dark:text-indigo-400">
                        <span className="break-all">{ticket.portalUrl}</span><ExternalLink size={14} className="mt-0.5 shrink-0" />
                      </a>
                    ) : '\u2014'}
                  </td>
                  <td className={`${cellClass} whitespace-nowrap`}>{displayDate(ticket.confirmedAt)}</td>
                  <td className={`${cellClass} whitespace-nowrap`}>{displayDate(ticket.resolvedOn)}</td>
                  <td className={cellClass}><p className="min-w-52 max-w-sm whitespace-pre-wrap break-words">{ticket.problem}</p></td>
                  <td className={cellClass}><p className="min-w-52 max-w-sm whitespace-pre-wrap break-words">{ticket.solution || '\u2014'}</p></td>
                  <td className={`${cellClass} whitespace-nowrap`}>{ticket.type}</td>
                  <td className={`${cellClass} whitespace-nowrap`}>{ticket.category}</td>
                  <td className={`${cellClass} text-center`}>
                    <input type="checkbox" checked={ticket.isSettled} disabled={isSaving} onChange={event => void saveTicket({ ...ticket, isSettled: event.target.checked })} aria-label={`Rozliczony: ${ticket.problem}`} className="h-4 w-4 accent-indigo-600 disabled:opacity-50" />
                  </td>
                  <td className={cellClass}>
                    <div className="flex gap-1">
                      <button type="button" disabled={isSaving} onClick={() => { setError(''); setEditor(ticket); }} title="Edytuj" aria-label={`Edytuj: ${ticket.problem}`} className="rounded-lg p-2 text-gray-500 hover:bg-indigo-50 hover:text-indigo-600 disabled:opacity-50 dark:hover:bg-gray-700"><Edit2 size={16} /></button>
                      <button type="button" disabled={isSaving} onClick={() => void deleteTicket(ticket)} title={'Usu\u0144'} aria-label={`Usu\u0144: ${ticket.problem}`} className="rounded-lg p-2 text-gray-500 hover:bg-red-50 hover:text-red-600 disabled:opacity-50 dark:hover:bg-gray-700"><Trash2 size={16} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editor && (
        <TicketModal
          ticket={editor}
          isNew={!tickets.some(ticket => ticket.id === editor.id)}
          isSaving={isSaving}
          error={error}
          onClose={() => { if (!pendingRef.current) { setEditor(null); setError(''); } }}
          onSave={ticket => saveTicket(ticket, true)}
        />
      )}
    </section>
  );
};
