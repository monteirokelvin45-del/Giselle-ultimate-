import test from 'node:test';
import assert from 'node:assert/strict';
import viteConfig from '../vite.config.js';

test('development API and noVNC paths proxy to the local FastAPI process', async () => {
  const original = process.env.VITE_GISELLE_API_PROXY;
  delete process.env.VITE_GISELLE_API_PROXY;
  try {
    const config = await viteConfig({ mode: 'test' });
    for (const path of ['/api', '/healthz', '/readyz', '/docs', '/openapi.json', '/vnc']) {
      assert.equal(config.server.proxy[path].target, 'http://127.0.0.1:8000', `${path} target`);
    }
    assert.equal(config.server.proxy['/vnc'].ws, true);
  } finally {
    if (original === undefined) delete process.env.VITE_GISELLE_API_PROXY;
    else process.env.VITE_GISELLE_API_PROXY = original;
  }
});

test('development proxy target can be overridden without exposing it to browser code', async () => {
  const original = process.env.VITE_GISELLE_API_PROXY;
  process.env.VITE_GISELLE_API_PROXY = 'http://127.0.0.1:7860';
  try {
    const config = await viteConfig({ mode: 'test' });
    assert.equal(config.server.proxy['/healthz'].target, 'http://127.0.0.1:7860');
  } finally {
    if (original === undefined) delete process.env.VITE_GISELLE_API_PROXY;
    else process.env.VITE_GISELLE_API_PROXY = original;
  }
});
