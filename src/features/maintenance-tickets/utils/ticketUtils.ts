import type { MaintenanceTicket } from '../../../types';

export const TICKET_TYPES = ['B\u0142\u0105d', 'Awaria', 'Usterka', 'Pytanie'] as const;
export const TICKET_CATEGORIES = ['Krytyczny', 'Wa\u017cny', 'Zwyk\u0142y', 'Kosmetyczny'] as const;

const isValidDate = (value: string, withTime: boolean) => {
  const pattern = withTime ? /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/ : /^\d{4}-\d{2}-\d{2}$/;
  if (!pattern.test(value)) return false;
  const date = new Date(`${value.slice(0, 10)}T12:00:00`);
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  return date.getFullYear() === year && date.getMonth() + 1 === month && date.getDate() === day
    && (!withTime || (Number(value.slice(11, 13)) < 24 && Number(value.slice(14, 16)) < 60));
};

export const getMaintenanceTicketError = (ticket: MaintenanceTicket): string => {
  const fields = ['id', 'projectId', 'reportedAt', 'portalUrl', 'confirmedAt', 'resolvedOn', 'problem', 'solution'] as const;
  if (!ticket || fields.some(field => typeof ticket[field] !== 'string')
    || !ticket.id.trim() || !ticket.projectId.trim() || typeof ticket.isSettled !== 'boolean') {
    return 'Niepoprawne dane zg\u0142oszenia.';
  }
  if (!ticket.problem.trim()) return 'Podaj opis problemu.';
  if (!isValidDate(ticket.reportedAt, true)) return 'Podaj poprawn\u0105 dat\u0119 i godzin\u0119 zg\u0142oszenia.';
  if (ticket.confirmedAt && !isValidDate(ticket.confirmedAt, true)) return 'Podaj poprawn\u0105 dat\u0119 i godzin\u0119 potwierdzenia.';
  const resolutionHasTime = ticket.resolvedOn.includes('T');
  if (ticket.resolvedOn && !isValidDate(ticket.resolvedOn, resolutionHasTime)) return 'Podaj poprawn\u0105 dat\u0119 i godzin\u0119 realizacji.';
  if (ticket.confirmedAt && ticket.confirmedAt < ticket.reportedAt) return 'Potwierdzenie nie mo\u017ce by\u0107 wcze\u015bniejsze ni\u017c zg\u0142oszenie.';
  if (ticket.resolvedOn && ticket.resolvedOn < (resolutionHasTime ? ticket.reportedAt : ticket.reportedAt.slice(0, 10))) return 'Realizacja nie mo\u017ce by\u0107 wcze\u015bniejsza ni\u017c zg\u0142oszenie.';
  if (!TICKET_TYPES.includes(ticket.type)) return 'Wybierz typ zg\u0142oszenia.';
  if (!TICKET_CATEGORIES.includes(ticket.category)) return 'Wybierz kategori\u0119 zg\u0142oszenia.';
  if (ticket.portalUrl.trim()) {
    try {
      const url = new URL(ticket.portalUrl.trim());
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'Podaj adres portalu zaczynaj\u0105cy si\u0119 od http:// lub https://.';
    } catch {
      return 'Podaj poprawny adres URL portalu.';
    }
  }
  return '';
};
