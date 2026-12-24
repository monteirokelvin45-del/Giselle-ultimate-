import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSpaceFrame } from '../src/space-frame.js';

const baseSpace = {
  id: 'safe-1',
  title: 'Divisor',
  description: 'Calcula uma divisão.',
  inputs: [
    { id: 'total', label: 'Total', initial_value: 100 },
    { id: 'people', label: 'Pessoas', initial_value: 2 },
  ],
  formula: { operation: 'per_person', input_ids: ['total', 'people'] },
  result_label: 'Por pessoa',
};

test('builds an offline, script-sandbox-ready numerical mini-app', () => {
  const html = buildSpaceFrame(baseSpace);
  assert.match(html, /default-src 'none'/);
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /new Intl\.NumberFormat\('pt-MZ'/);
  assert.match(html, /case'per_person'/);
  assert.match(html, /giselle-space-update/);
  assert.doesNotMatch(html, /\b(?:fetch|XMLHttpRequest|localStorage|eval)\s*\(/);
});

test('escapes attacker-controlled HTML and renders labels as text nodes', () => {
  const malicious = {
    ...baseSpace,
    title: '</script><script>alert(1)</script>',
    inputs: baseSpace.inputs.map((field, index) => index ? field : ({ ...field, label: '<img src=x onerror=alert(1)>' })),
    description: 'https://attacker.invalid/track',
  };
  const html = buildSpaceFrame(malicious);
  assert.doesNotMatch(html, /<\/script><script>alert\(1\)/);
  const embedded = html.split('<script type="application/json" id="spec">')[1]?.split('</script>')[0];
  assert.ok(embedded);
  assert.doesNotMatch(embedded, /[<>]/);
  assert.equal(JSON.parse(embedded).title, malicious.title);
  assert.ok(html.includes('caption.textContent=field.label'));
  assert.doesNotMatch(html, /innerHTML\s*=/);
  assert.match(html, /default-src 'none'/);
});
