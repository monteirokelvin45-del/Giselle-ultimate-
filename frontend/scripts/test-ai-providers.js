/**
 * Teste de conectividade dos modelos de IA do Pollinations.
 *
 * Envia "ping" para os 3 modelos públicos (openai, llama, mistral),
 * mede a latência de cada um e imprime uma tabela no console.
 * Sai com código 0 se pelo menos 1 modelo responder com sucesso,
 * ou código 1 se todos falharem.
 *
 * Uso: node scripts/test-ai-providers.js
 */

const POLLINATIONS_BASE = 'https://text.pollinations.ai';
const CHAT_PATH = '/openai/v1/chat/completions';
const TIMEOUT_MS = 10000;

const MODELS = [
  { id: 'openai', label: 'OpenAI', emoji: '⚡' },
  { id: 'llama', label: 'Llama 3.3', emoji: '🧠' },
  { id: 'mistral', label: 'Mistral', emoji: '✨' },
];

function withTimeout(promise, ms) {
  const timeout = new Promise((_, reject) =>
    setTimeout(() => reject(new Error(`Timeout após ${ms}ms`)), ms)
  );
  return Promise.race([promise, timeout]);
}

async function pingModel(model) {
  const start = Date.now();
  try {
    const response = await withTimeout(
      fetch(`${POLLINATIONS_BASE}${CHAT_PATH}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: model.id,
          messages: [{ role: 'user', content: 'ping' }],
          temperature: 0.65,
          max_tokens: 900,
        }),
      }),
      TIMEOUT_MS
    );

    const elapsed = Date.now() - start;

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      return {
        model: model.label,
        emoji: model.emoji,
        status: 'FALHOU',
        time: elapsed,
        error: `HTTP ${response.status}${text ? ` — ${text.slice(0, 80)}` : ''}`,
      };
    }

    const data = await response.json();
    const content =
      data?.choices?.[0]?.message?.content ||
      data?.content ||
      JSON.stringify(data).slice(0, 200);

    if (!content || content.trim() === '') {
      return {
        model: model.label,
        emoji: model.emoji,
        status: 'FALHOU',
        time: elapsed,
        error: 'Resposta vazia',
      };
    }

    return {
      model: model.label,
      emoji: model.emoji,
      status: 'OK',
      time: elapsed,
    };
  } catch (error) {
    const elapsed = Date.now() - start;
    return {
      model: model.label,
      emoji: model.emoji,
      status: 'FALHOU',
      time: elapsed,
      error: error.message,
    };
  }
}

function pad(text, length) {
  return text.length >= length ? text : text + ' '.repeat(length - text.length);
}

async function main() {
  console.log('\n🔍 Testando conectividade dos modelos de IA (Pollinations)...\n');

  const results = [];
  for (const model of MODELS) {
    const result = await pingModel(model);
    results.push(result);
  }

  const colModel = 22;
  const colStatus = 10;
  const colTime = 10;

  console.log(
    pad('Modelo', colModel) +
    pad('Status', colStatus) +
    pad('Latência', colTime) +
    'Detalhe'
  );
  console.log(
    '-'.repeat(colModel) +
    '-'.repeat(colStatus) +
    '-'.repeat(colTime) +
    '----------------------------------------'
  );

  let okCount = 0;
  for (const r of results) {
    const detail = r.status === 'OK' ? '' : r.error || '';
    console.log(
      `${r.emoji} ${pad(r.model, colModel - 2)}` +
      pad(`[${r.status}]`, colStatus) +
      pad(`${r.time} ms`, colTime) +
      detail
    );
    if (r.status === 'OK') okCount++;
  }

  console.log('');

  if (okCount > 0) {
    console.log(
      `✅ Sucesso: ${okCount}/3 modelo(s) respondeu(ram). O sistema de fallback em cascata `
      + 'tem pelo menos 1 IA ativa para responder no celular.\n'
    );
    process.exit(0);
  } else {
    console.log(
      '❌ Falha: nenhum dos 3 modelos respondeu. Verifique a conexão de rede.\n'
    );
    process.exit(1);
  }
}

main().catch((error) => {
  console.error('Erro inesperado:', error.message);
  process.exit(1);
});
