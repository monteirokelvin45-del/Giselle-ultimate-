import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeApiBase, resolveApiUrl } from '../src/api-base.js';

test('native API paths resolve against an HTTPS server origin', () => {
  assert.equal(
    resolveApiUrl('/api/v1/models', { native: true, baseUrl: 'https://giselle.example/' }),
    'https://giselle.example/api/v1/models',
  );
  assert.equal(resolveApiUrl('/healthz'), '/healthz', 'web builds keep same-origin routing');
});

test('allows the Android emulator host for local development only', () => {
  assert.equal(normalizeApiBase('http://10.0.2.2:7860'), 'http://10.0.2.2:7860');
  assert.throws(() => normalizeApiBase('http://192.168.1.12:7860'), /Use HTTPS/);
});

test('rejects credentials, subpaths, queries, fragments and unsafe paths', () => {
  for (const value of [
    'https://user:pass@giselle.example',
    'https://giselle.example/api',
    'https://giselle.example?token=secret',
    'https://giselle.example/#fragment',
    'file:///data/local',
  ]) assert.throws(() => normalizeApiBase(value));
  assert.throws(() => resolveApiUrl('//attacker.example/path', { native: true, baseUrl: 'https://giselle.example' }));
});

test('empty baseUrl falls back to the default server instead of throwing', () => {
  const base = normalizeApiBase('');
  assert.ok(base.startsWith('https://'), 'default base must be an absolute HTTPS origin');
  assert.equal(
    resolveApiUrl('/healthz', { native: true, baseUrl: '' }),
    new URL('/healthz', `${base}/`).toString(),
    'native path must resolve against the default origin');
});

test('native resolution with no baseUrl uses the default origin', () => {
  const url = resolveApiUrl('/api/v1/chat/completions', { native: true });
  assert.ok(url.startsWith('https://'), 'must be an absolute URL');
  assert.ok(url.endsWith('/api/v1/chat/completions'), 'must preserve the path');
});

test('web resolution ignores baseUrl and returns the relative path', () => {
  assert.equal(resolveApiUrl('/healthz'), '/healthz');
  assert.equal(resolveApiUrl('/api/v1/chat/completions', { native: false, baseUrl: 'https://qualquer.coisa' }), '/api/v1/chat/completions');
});
