/**
 * Provider layer — talks to OpenAI / Anthropic / Google straight over their
 * REST APIs with `fetch` (no SDK), so the app has a tiny dependency surface
 * and runs anywhere.
 *
 * Every provider exposes the same streaming contract: an async generator that
 * yields text deltas. When no API key is configured the engine falls back to
 * `mockStream`, a deterministic generator, so the whole builder is demoable
 * offline — a deliberate "ultimate" affordance for local evaluation.
 */
import type { ProviderId } from "./models";

export interface GenerateArgs {
  provider: ProviderId;
  modelId: string;
  system?: string;
  prompt: string;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}

export interface GenerateResult {
  text: string;
  promptTokens: number;
  completionTokens: number;
  /** true when served by the offline mock */
  mocked: boolean;
}

export type TokenYielder = AsyncGenerator<string, GenerateResult, void>;

export function hasKey(provider: ProviderId): boolean {
  const map: Record<ProviderId, string | undefined> = {
    openai: process.env.OPENAI_API_KEY,
    anthropic: process.env.ANTHROPIC_API_KEY,
    google: process.env.GOOGLE_API_KEY,
  };
  return Boolean(map[provider]?.trim());
}

export function availableProviders(): ProviderId[] {
  return (["openai", "anthropic", "google"] as ProviderId[]).filter(hasKey);
}

export function streamGenerate(args: GenerateArgs): TokenYielder {
  if (!hasKey(args.provider)) return mockStream(args);
  switch (args.provider) {
    case "openai":
      return openaiStream(args);
    case "anthropic":
      return anthropicStream(args);
    case "google":
      return googleStream(args);
  }
}

/* ------------------------------- OpenAI ------------------------------ */

async function* openaiStream(a: GenerateArgs): TokenYielder {
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
    },
    body: JSON.stringify({
      model: a.modelId,
      temperature: a.temperature ?? 0.7,
      max_tokens: a.maxTokens ?? 1024,
      stream: true,
      stream_options: { include_usage: true },
      messages: [
        ...(a.system ? [{ role: "system", content: a.system }] : []),
        { role: "user", content: a.prompt },
      ],
    }),
    signal: a.signal,
  });
  if (!res.ok || !res.body) throw new Error(`OpenAI ${res.status}: ${await safeText(res)}`);

  let text = "";
  let pt = 0;
  let ct = 0;
  for await (const data of readSSE(res.body)) {
    try {
      const json = JSON.parse(data);
      const delta: string = json.choices?.[0]?.delta?.content ?? "";
      if (delta) {
        text += delta;
        yield delta;
      }
      if (json.usage) {
        pt = json.usage.prompt_tokens ?? pt;
        ct = json.usage.completion_tokens ?? ct;
      }
    } catch {
      /* ignore keep-alive frames */
    }
  }
  return { text, promptTokens: pt, completionTokens: ct, mocked: false };
}

/* ------------------------------ Anthropic ---------------------------- */

async function* anthropicStream(a: GenerateArgs): TokenYielder {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": process.env.ANTHROPIC_API_KEY ?? "",
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: a.modelId,
      max_tokens: a.maxTokens ?? 1024,
      temperature: a.temperature ?? 0.7,
      stream: true,
      system: a.system || undefined,
      messages: [{ role: "user", content: a.prompt }],
    }),
    signal: a.signal,
  });
  if (!res.ok || !res.body) throw new Error(`Anthropic ${res.status}: ${await safeText(res)}`);

  let text = "";
  let pt = 0;
  let ct = 0;
  for await (const data of readSSE(res.body)) {
    try {
      const json = JSON.parse(data);
      if (json.type === "content_block_delta") {
        const delta: string = json.delta?.text ?? "";
        if (delta) {
          text += delta;
          yield delta;
        }
      } else if (json.type === "message_start") {
        pt = json.message?.usage?.input_tokens ?? pt;
      } else if (json.type === "message_delta") {
        ct = json.usage?.output_tokens ?? ct;
      }
    } catch {
      /* ignore */
    }
  }
  return { text, promptTokens: pt, completionTokens: ct, mocked: false };
}

/* -------------------------------- Google ----------------------------- */

async function* googleStream(a: GenerateArgs): TokenYielder {
  const url =
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(a.modelId)}` +
    `:streamGenerateContent?alt=sse&key=${process.env.GOOGLE_API_KEY}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      systemInstruction: a.system ? { parts: [{ text: a.system }] } : undefined,
      contents: [{ role: "user", parts: [{ text: a.prompt }] }],
      generationConfig: {
        temperature: a.temperature ?? 0.7,
        maxOutputTokens: a.maxTokens ?? 1024,
      },
    }),
    signal: a.signal,
  });
  if (!res.ok || !res.body) throw new Error(`Google ${res.status}: ${await safeText(res)}`);

  let text = "";
  for await (const data of readSSE(res.body)) {
    try {
      const json = JSON.parse(data);
      const parts = json.candidates?.[0]?.content?.parts ?? [];
      for (const p of parts) {
        if (typeof p.text === "string" && p.text) {
          text += p.text;
          yield p.text;
        }
      }
    } catch {
      /* ignore */
    }
  }
  return {
    text,
    promptTokens: Math.round(a.prompt.length / 4),
    completionTokens: Math.round(text.length / 4),
    mocked: false,
  };
}

/* --------------------------- offline mock ---------------------------- */

/** Word budget used to fake a plausible-length answer. */
const MOCK_CHUNK = 90;

export async function* mockStream(a: GenerateArgs): TokenYielder {
  const topic = firstMeaningfulLine(a.prompt);
  const sentences = [
    `**Análise — ${a.modelId}**`,
    `Entendi a solicitação sobre "${topic}". Este é um resultado de demonstração: nenhuma chave de API foi configurada para o provedor ${a.provider}.`,
    `Pontos-chave: (1) o fluxo foi executado na ordem topológica correta;`,
    `(2) os nós de Knowledge injetaram contexto no prompt;`,
    `(3) o estimador de custo registrou ${Math.round(a.prompt.length / 4)} tokens de entrada.`,
    `Para obter respostas reais, adicione ${envName(a.provider)} em .env.local e reinicie o servidor.`,
    `A arquitetura do node, do engine e do streaming permanece idêntica entre os modos mock e real.`,
  ];

  let text = "";
  for (const s of sentences) {
    for (let i = 0; i < s.length; i += MOCK_CHUNK) {
      const piece = s.slice(i, i + MOCK_CHUNK);
      text += piece;
      await sleep(28);
      yield piece;
    }
    text += "\n\n";
    await sleep(60);
    yield "\n\n";
  }
  return {
    text,
    promptTokens: Math.round(a.prompt.length / 4),
    completionTokens: Math.round(text.length / 4),
    mocked: true,
  };
}

function envName(p: ProviderId): string {
  return p === "openai" ? "OPENAI_API_KEY" : p === "anthropic" ? "ANTHROPIC_API_KEY" : "GOOGLE_API_KEY";
}

function firstMeaningfulLine(s: string): string {
  const line = s
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .pop();
  return (line ?? "sua solicitação").slice(0, 80);
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

/* ------------------------------ SSE reader --------------------------- */

async function* readSSE(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (line.startsWith("data:")) {
        const payload = line.slice(5).trim();
        if (payload && payload !== "[DONE]") yield payload;
      }
    }
  }
}

async function safeText(res: Response): Promise<string> {
  try {
    return (await res.text()).slice(0, 300);
  } catch {
    return "(sem corpo)";
  }
}

/* ----------------------------- embeddings ---------------------------- */

export async function embedTexts(texts: string[]): Promise<number[][] | null> {
  if (!hasKey("openai") || process.env.GISELLE_EMBEDDINGS !== "openai") return null;
  const res = await fetch("https://api.openai.com/v1/embeddings", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
    },
    body: JSON.stringify({ model: "text-embedding-3-small", input: texts }),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { data: { embedding: number[] }[] };
  return json.data.map((d) => d.embedding);
}
