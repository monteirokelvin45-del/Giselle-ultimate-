const INTERNATIONAL_PHONE = /^\+[1-9]\d{7,14}$/;

function formatCalendarStamp(date) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

export function buildExternalAppUrl({ kind, recipient = '', subject = '', body = '', eventDate = '' }) {
  if (!new Set(['email', 'calendar', 'whatsapp', 'sms', 'call']).has(kind)) throw new Error('Aplicativo não suportado.');
  const phone = recipient.replace(/[^+\d]/g, '');
  if (kind === 'email') {
    const address = recipient.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new Error('Informe um endereço de e-mail válido.');
    return `mailto:${encodeURIComponent(address)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }
  if (kind === 'calendar') {
    if (!subject.trim() || !eventDate) throw new Error('Informe o título e a data do evento.');
    const start = new Date(eventDate);
    if (Number.isNaN(start.getTime())) throw new Error('A data do evento não é válida.');
    const end = new Date(start.getTime() + 60 * 60 * 1000);
    return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(subject)}&dates=${formatCalendarStamp(start)}/${formatCalendarStamp(end)}&details=${encodeURIComponent(body)}&location=${encodeURIComponent(recipient)}`;
  }
  if (!INTERNATIONAL_PHONE.test(phone)) throw new Error('Informe um número internacional válido, por exemplo +258 84 123 4567.');
  if (kind === 'whatsapp') return `https://wa.me/${phone.slice(1)}?text=${encodeURIComponent(body)}`;
  if (kind === 'sms') return `sms:${phone}?body=${encodeURIComponent(body)}`;
  if (kind === 'call') return `tel:${phone}`;
  throw new Error('Aplicativo não suportado.');
}
