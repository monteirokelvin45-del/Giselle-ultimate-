import test from 'node:test';
import assert from 'node:assert/strict';
import { generateText } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';

test('ai/test mock drives generateText deterministically without a provider or network', async () => {
  const model = new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: 'text', text: 'Resposta controlada pelo teste.' }],
      finishReason: { unified: 'stop', raw: undefined },
      usage: {
        inputTokens: { total: 12, noCache: 12, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 7, text: 7, reasoning: undefined },
      },
      warnings: [],
    },
  });

  const result = await generateText({
    model,
    prompt: 'Responda brevemente em português.',
  });

  assert.equal(result.text, 'Resposta controlada pelo teste.');
  assert.equal(result.steps[0].finishReason, 'stop');
  assert.equal(model.doGenerateCalls.length, 1);
  assert.equal(model.doGenerateCalls[0].prompt[0].content[0].text, 'Responda brevemente em português.');
});
