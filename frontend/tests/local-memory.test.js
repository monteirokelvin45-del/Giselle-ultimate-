import test from 'node:test';
import assert from 'node:assert/strict';
import { containsSensitiveMemory, interpretMemoryCommand, readMemories } from '../src/local-memory.js';

test('allows a simple memory and responds to local recall without forwarding it', () => {
  const memories = [{ id: 'a', note: 'Estaciono no piso 3', createdAt: 100 }];
  const response = interpretMemoryCommand('Onde estacionei?', memories);
  assert.equal(response.type, 'answer');
  assert.match(response.reply, /piso 3/);
  assert.equal(interpretMemoryCommand('Lembra que prefiro chá sem açúcar', memories).type, 'save');
});

test('blocks likely credentials, contextual OTPs, and valid payment-card numbers', () => {
  assert.equal(containsSensitiveMemory('API key: sk-live-' + 'a'.repeat(28)), true);
  assert.equal(containsSensitiveMemory('Código de verificação 483921'), true);
  assert.equal(containsSensitiveMemory('Cartão 4111 1111 1111 1111'), true);
  assert.equal(containsSensitiveMemory('Estaciono no piso 3; telefone +258 84 123 4567'), false);
});

test('deletes only matching memories and clears only after a clear-all command', () => {
  const memories = [{ id: 'a', note: 'Estaciono no piso 3', createdAt: 100 }, { id: 'b', note: 'Gosto de chá', createdAt: 200 }];
  assert.deepEqual(interpretMemoryCommand('Esquece onde estacionei', memories).ids, ['a']);
  assert.equal(interpretMemoryCommand('apaga todas as memórias', memories).type, 'clear');
});

test('loads only valid, non-sensitive, bounded local memory records', () => {
  const data = [
    { id: 'a', note: 'Prefiro chá', createdAt: 100 },
    { id: 'b', note: 'OTP 483921', createdAt: 100 },
    { id: 'c', note: 'x'.repeat(241), createdAt: 100 },
  ];
  const result = readMemories({ getItem: () => JSON.stringify(data) });
  assert.deepEqual(result.map((item) => item.id), ['a']);
});
