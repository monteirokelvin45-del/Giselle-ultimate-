import test from 'node:test';
import assert from 'node:assert/strict';
import { buildExternalAppUrl } from '../src/external-app-links.js';

test('builds a prefilled email composer URL without sending it', () => {
  const target = buildExternalAppUrl({ kind: 'email', recipient: 'giselle@example.org', subject: 'Olá & agenda', body: 'Bom dia' });
  assert.match(target, /^mailto:/);
  assert.match(target, /subject=Ol%C3%A1%20%26%20agenda/);
  assert.match(target, /body=Bom%20dia/);
});

test('creates a Calendar template URL with encoded title, details, location and date range', () => {
  const target = new URL(buildExternalAppUrl({ kind: 'calendar', recipient: 'Maputo', subject: 'Reunião', body: 'Plano & pauta', eventDate: '2027-05-14T14:30' }));
  assert.equal(target.searchParams.get('action'), 'TEMPLATE');
  assert.equal(target.searchParams.get('text'), 'Reunião');
  assert.equal(target.searchParams.get('details'), 'Plano & pauta');
  assert.equal(target.searchParams.get('location'), 'Maputo');
  assert.match(target.searchParams.get('dates'), /^20270514T/);
});

test('formats WhatsApp, SMS and call intents with an international number', () => {
  assert.equal(buildExternalAppUrl({ kind: 'whatsapp', recipient: '+258 84 123 4567', body: 'Olá Giselle' }), 'https://wa.me/258841234567?text=Ol%C3%A1%20Giselle');
  assert.equal(buildExternalAppUrl({ kind: 'sms', recipient: '+258 84 123 4567', body: 'Olá' }), 'sms:+258841234567?body=Ol%C3%A1');
  assert.equal(buildExternalAppUrl({ kind: 'call', recipient: '+258 84 123 4567' }), 'tel:+258841234567');
});

test('rejects invalid recipients, missing event fields, and unknown actions', () => {
  assert.throws(() => buildExternalAppUrl({ kind: 'email', recipient: 'não-é-email' }), /e-mail válido/);
  assert.throws(() => buildExternalAppUrl({ kind: 'whatsapp', recipient: '841234567' }), /número internacional/);
  assert.throws(() => buildExternalAppUrl({ kind: 'sms', recipient: '+258 5555' }), /número internacional/);
  assert.throws(() => buildExternalAppUrl({ kind: 'calendar', subject: '', eventDate: '' }), /título e a data/);
  assert.throws(() => buildExternalAppUrl({ kind: 'unsupported' }), /não suportado/);
});
