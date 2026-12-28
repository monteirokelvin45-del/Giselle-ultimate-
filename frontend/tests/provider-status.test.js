import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyProviderFailure, providerStatusHint, providerStatusLabel } from '../src/provider-status.js';

test('distinguishes a failed upstream from an API health check', () => {
  assert.equal(classifyProviderFailure({ status: 502 }), 'offline');
  assert.equal(classifyProviderFailure({ status: 503 }), 'offline');
  assert.equal(classifyProviderFailure(new TypeError('Failed to fetch')), 'offline');
});

test('surfaces provider rate limiting and request errors separately', () => {
  assert.equal(classifyProviderFailure({ status: 429 }), 'rate-limited');
  assert.equal(classifyProviderFailure({ status: 422 }), 'error');
});

test('never describes an untested provider as online', () => {
  assert.equal(providerStatusLabel('unknown'), 'NÃO TESTADA');
  assert.equal(providerStatusHint('unknown'), 'Ainda não foi testado com uma conversa');
  assert.equal(providerStatusLabel('online'), 'RESPONDE');
  assert.equal(providerStatusHint('offline'), 'Verifique a conexão do backend com o provedor');
});
