import type { Stakeholder } from '../../../types';

const escapeHtml = (value: string) => value
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

export function buildAttendanceClipboard(stakeholders: readonly Stakeholder[]): { html: string; text: string } | null {
  const present = stakeholders.filter(person => person.isPresent);
  const groups = [
    { heading: 'Zamawiający', company: 'customer' },
    { heading: 'Wykonawca', company: 'contractor' },
  ].map(group => ({
    heading: group.heading,
    names: present.filter(person => person.company === group.company)
      .map(person => person.name.replace(/[\t\r\n]+/g, ' ')),
  }));
  if (!groups.some(group => group.names.length)) return null;

  return {
    html: groups.map(({ heading, names }) =>
      `<p><strong>${heading}</strong></p>${names.length ? `<ul>${names.map(name => `<li>${escapeHtml(name)}</li>`).join('')}</ul>` : ''}`
    ).join(''),
    text: groups.map(({ heading, names }) => [heading, ...names.map(name => `- ${name}`)].join('\n')).join('\n\n'),
  };
}
