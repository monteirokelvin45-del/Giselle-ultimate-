import test from 'node:test';
import assert from 'node:assert/strict';
import {
  describeApiFailure, hasConfiguredServer, normalizeApiBase, resolveApiUrl,
} from '../src/api-base.js';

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

test('an unconfigured server is distinguishable from an invalid one', () => {
  assert.throws(() => normalizeApiBase(''), (error) => error.code === 'server_not_configured');
  assert.throws(() => normalizeApiBase('   '), (error) => error.code === 'server_not_configured');
  assert.throws(() => normalizeApiBase('hf.space'), (error) => error.code === 'server_invalid');
  assert.throws(() => normalizeApiBase('http://192.168.1.9:7860'), (error) => error.code === 'server_invalid');
});

test('hasConfiguredServer only demands a value on native builds', () => {
  const read = (value) => ({ getItem: () => value });
  assert.equal(hasConfiguredServer({ native: false, storage: { getItem: () => { throw new Error('no storage'); } } }), true);
  assert.equal(hasConfiguredServer({ native: true, storage: read('') }), false);
  assert.equal(hasConfiguredServer({ native: true, storage: read('   ') }), false);
  assert.equal(hasConfiguredServer({ native: true, storage: read('https://giselle.example') }), true);
});

test('a missing server URL is never described as a gateway failure', () => {
  let error;
  try { normalizeApiBase(''); } catch (caught) { error = caught; }
  const info = describeApiFailure(error, { baseUrl: '' });
  assert.equal(info.kind, 'config');
  assert.equal(info.attempted, false, 'no request left the device');
  assert.match(info.headline, /não sabe onde fica o servidor/i);
  assert.doesNotMatch(`${info.headline} ${info.detail}`, /gateway/i);
});

test('network failures admit the request was attempted', () => {
  const info = describeApiFailure(new TypeError('Failed to fetch'), { baseUrl: 'https://giselle.example' });
  assert.equal(info.kind, 'network');
  assert.equal(info.attempted, true);
  assert.match(info.detail, /giselle\.example/);
});

test('auth and startup states get their own actionable wording', () => {
  const unauthorized = Object.assign(new Error('nope'), { status: 401 });
  assert.equal(describeApiFailure(unauthorized).kind, 'auth');
  assert.equal(describeApiFailure(Object.assign(new Error('nope'), { status: 503 })).kind, 'unavailable');
  assert.equal(describeApiFailure(Object.assign(new Error('nope'), { status: 500 })).kind, 'server');
});

test('path misuse is a config error, not a server error', () => {
  assert.throws(() => resolveApiUrl('//evil', { native: true, baseUrl: 'https://giselle.example' }), (error) => error.code === 'path_invalid');
});
