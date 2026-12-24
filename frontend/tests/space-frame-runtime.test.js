import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { buildSpaceFrame } from '../src/space-frame.js';

const space = {
  id: 'runtime-check',
  title: 'Dividir viagem',
  description: 'Divide uma despesa por pessoa.',
  inputs: [
    { id: 'total', label: 'Total em MZN', initial_value: 1200 },
    { id: 'people', label: 'Pessoas', initial_value: 4 },
  ],
  formula: { operation: 'per_person', input_ids: ['total', 'people'] },
  result_label: 'Por pessoa',
};

class MockElement {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.listeners = {};
    this.dataset = {};
    this.value = '';
    this.textContent = '';
    this.className = '';
  }
  append(...children) { this.children.push(...children); }
  addEventListener(type, handler) { this.listeners[type] = handler; }
  fire(type) { this.listeners[type]?.({ target: this }); }
}

function runSpace(spec) {
  const elements = new Map([
    ['spec', { textContent: JSON.stringify(spec) }],
    ['fields', new MockElement('div')],
    ['result-label', new MockElement('span')],
    ['result-value', new MockElement('strong')],
  ]);
  const listeners = {};
  const sent = [];
  const parent = { postMessage: (data, origin) => sent.push({ data, origin }) };
  const html = buildSpaceFrame(spec);
  const script = html.match(/<script>\s*([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script, 'runtime script is included');
  vm.runInNewContext(script, {
    document: {
      getElementById: (id) => elements.get(id),
      createElement: (tag) => new MockElement(tag),
    },
    window: { addEventListener: (type, handler) => { listeners[type] = handler; } },
    parent,
    Intl,
    Number,
    String,
    Map,
    JSON,
  });
  return { elements, listeners, sent, parent };
}

test('mini-app calculates, reports local values, and hydrates only from its parent', () => {
  const { elements, listeners, sent, parent } = runSpace(space);
  assert.equal(elements.get('result-label').textContent, 'Por pessoa');
  assert.equal(elements.get('result-value').textContent, '300');

  const total = elements.get('fields').children[0].children[1];
  total.value = '1600';
  total.fire('input');
  assert.equal(elements.get('result-value').textContent, '400');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].data.type, 'giselle-space-update');
  assert.equal(sent[0].data.values.total, '1600');

  listeners.message({
    source: {},
    data: { type: 'giselle-space-hydrate', spaceId: space.id, values: { total: '800', people: '4' } },
  });
  assert.equal(elements.get('result-value').textContent, '400', 'untrusted sibling frame cannot hydrate the app');

  listeners.message({
    source: parent,
    data: { type: 'giselle-space-hydrate', spaceId: space.id, values: { total: '800', people: '4' } },
  });
  assert.equal(elements.get('result-value').textContent, '200');
});

test('division by zero produces a safe placeholder instead of Infinity', () => {
  const zeroSpace = {
    ...space,
    inputs: [space.inputs[0], { ...space.inputs[1], initial_value: 0 }],
    formula: { operation: 'divide', input_ids: ['total', 'people'] },
  };
  const { elements } = runSpace(zeroSpace);
  assert.equal(elements.get('result-value').textContent, '—');
});
