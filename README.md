# Giselle-ultimate

> Estúdio visual para compor **fluxos de agentes de IA** — adaptado do projeto open source
> [giselles-ai/giselle](https://github.com/giselles-ai/giselle), reconstruído como uma **app Next.js
> auto-contida**: clonar, `npm install`, `npm run dev`. Sem Supabase, sem Postgres, sem Stripe,
> sem Trigger.dev.

**Stack:** Next.js 15 (App Router) · React 19 · TypeScript strict · Tailwind CSS · React Flow
(`@xyflow/react`) · Zustand · Vercel AI SDK substituído por chamadas REST diretas aos provedores.

---

## Rodando

```bash
npm install
cp .env.local.example .env.local   # opcional — funciona sem nenhuma chave
npm run dev                        # http://localhost:3000
```

| Rota         | O que é                                                    |
| ------------ | ---------------------------------------------------------- |
| `/`          | Landing com estado dos provedores e do índice local         |
| `/studio`    | O editor visual de workflows                                 |
| `/knowledge` | Knowledge Store (indexar, buscar, testar RAG)               |

### Modo demo (sem chave de API)

Sem `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `GOOGLE_API_KEY` o app **não quebra nem fica
limitado a meio caminho**: o engine executa o grafo real — ordem topológica, interpolação de
prompts, RAG, streaming e medição de tokens — usando um gerador determinístico. O único nó que
muda de comportamento é o provedor de linguagem. Tudo o mais é idêntico ao modo ao vivo, o que faz
do repo um bom ambiente para desenvolver e testar fluxos offline.

---

## O que tem aqui

| Recurso | Onde |
| --- | --- |
| 🎨 **Visual Agent Builder** — canvas drag-and-drop, portas tipadas, saída token a token *dentro* do nó | `src/components/FlowCanvas.tsx`, `src/components/nodes/WorkflowNode.tsx` |
| 🤖 **Multi-Model Composition** — GPT, Claude e Gemini em nós separados do mesmo fluxo | `src/lib/models.ts`, `src/lib/providers.ts` |
| 📁 **Knowledge Store local** — RAG com TF-IDF, chunking por parágrafo, zero dependência externa | `src/lib/rag.ts` |
| ⚙️ **Workflow Engine** — validação, ordenação topológica, stream NDJSON | `src/lib/engine.ts`, `src/app/api/run/route.ts` |
| 💰 **Cost Estimator** — preço por 1M tokens, custo da execução e decomposição por nó | `src/lib/models.ts`, `src/components/RunPanel.tsx` |
| 🚀 **Template Hub** — Research Assistant, Code Reviewer multi-modelo, Gerador de PRD, Classificador | `src/lib/templates.ts` |
| 📦 **Import/Export** — o estado do canvas é um JSON versionável no Git | `src/lib/store.ts` |
| ⌨️ Autosave em `localStorage`, atalho `⌘/Ctrl+Enter` para executar | `src/components/Studio.tsx` |

---

## Arquitetura

```
src/
├── app/
│   ├── page.tsx                  landing (server component)
│   ├── studio/page.tsx           estúdio  (client, recebe provedores do server)
│   ├── knowledge/page.tsx        gerenciador do Knowledge Store
│   └── api/
│       ├── run/route.ts          POST → stream NDJSON de RunEvent
│       ├── knowledge/route.ts    GET list · POST ingest|search · DELETE
│       └── templates/route.ts    catálogo e grafos prontos
├── components/
│   ├── Studio.tsx                layout, autosave, atalhos
│   ├── TopBar.tsx                nome, validação, provedores, templates, import/export
│   ├── NodePalette.tsx           paleta arrastável
│   ├── FlowCanvas.tsx            React Flow + drop + minimap
│   ├── Inspector.tsx             config do nó selecionado + saída ao vivo
│   ├── RunPanel.tsx              playground, log, custo, aba JSON/API
│   ├── KnowledgeManager.tsx      índice, ingestão, busca de teste
│   └── nodes/WorkflowNode.tsx    componente único de nó (5 tipos)
└── lib/
    ├── types.ts                  contratos (WorkflowGraph, RunEvent, …)
    ├── nodeDefs.ts               definição declarativa de cada tipo de nó
    ├── graph.ts                  validação + topológica
    ├── engine.ts                 execução por nó e interpolação
    ├── providers.ts              OpenAI/Anthropic/Google REST + gerador demo
    ├── models.ts                 catálogo e preços
    ├── rag.ts                    tokenização, chunking, TF-IDF, cache
    ├── store.ts                  estado Zustand + persistência
    └── templates.ts              Template Hub
```

### Modelo de dados

Um workflow é apenas isto — e é o mesmo objeto que viaja pela API e que o exportar JSON produz:

```ts
type WorkflowGraph = {
  name: string;
  nodes: { id: string; kind: "input"|"llm"|"knowledge"|"transform"|"output";
           label: string; config: Record<string, unknown>;
           position?: { x: number; y: number } }[];
  edges: { id: string; source: string; target: string; targetHandle?: string }[];
};
```

### Como adicionar um tipo de nó

O sistema é dirigido por `src/lib/nodeDefs.ts`. Registrar uma entrada ali já pluga a paleta, o
inspetor, o minimap e a validação; só falta o `case` correspondente em `runNode()` (`engine.ts`)
e, se precisar de UI própria, um componente em `nodes/`.

---

## Interpolação de prompts

Nos nós `llm` e `transform`, o texto do prompt aceita variáveis resolvidas a montante:

| Variável | Resolve para |
| --- | --- |
| `{{prompt}}` | entrada conectada na porta `prompt` |
| `{{context}}` | entrada conectada na porta `context` (ou `query`) |
| `{{upstream}}` / `{{in}}` | todas as entradas concatenadas |
| `{{extra}}` | entrada conectada na porta `extra` |
| `{{NomeDoNó}}` / `{{nomeDaVariavel}}` | saída daquele nó específico |

Se um prompt de LLM não referenciar nenhuma variável de contexto, o engine anexa as entradas a jusante
automaticamente — contexto conectado nunca desaparece em silêncio.

---

## API

### `POST /api/run` → NDJSON de eventos

```bash
curl -N -X POST http://localhost:3000/api/run \
  -H 'content-type: application/json' \
  -d '{"graph": { ... }, "inputs": { "id-do-no-de-entrada": "valor" }}'
```

Eventos emitidos, um por linha:

```jsonc
{ "type": "run:start",  "runId": "run-lz8…", "order": ["i","l","o"] }
{ "type": "node:start", "nodeId": "l" }
{ "type": "node:token", "nodeId": "l", "text": "…" }
{ "type": "node:done",  "nodeId": "l", "output": "…", "usage": { "promptTokens": 52, "completionTokens": 152 } }
{ "type": "node:error", "nodeId": "l", "error": "…" }
{ "type": "run:done",   "cost": { "total": 0.000099, "byNode": { … } }, "outputs": { "Final": "…" } }
```

Grafo com ciclo ou vazio → `422` com a lista `issues[]`.

### `POST /api/knowledge`

```bash
# indexar
curl -X POST :3000/api/knowledge -d '{"name":"handbook","text":"…"}'
# buscar
curl -X POST :3000/api/knowledge -d '{"query":"rotação de tokens","topK":3,"collection":"doc-…"}'
```

### `GET /api/knowledge` · `DELETE /api/knowledge?id=` · `GET /api/templates[?id=]`

Rotas de infraestrutura (a última alimenta o smoke test e integrações); não têm entrada na landing.

---

## Conhecido e deliberado

- **Sem grafos cíclicos** — o engine recusa na validação. Agente com loop é o próximo passo natural.
- **Execução sequencial** — nós independentes são corridos em ordem topológica, não em paralelo.
- **Embeddings densos são opcionais** — por padrão o índice é TF-IDF (esparso, auditável, offline).
  Com `GISELLE_EMBEDDINGS=openai` e chave configurada, o mesmo contrato usa
  `text-embedding-3-small`.
- **Preços em `models.ts` são hardcoded** — atualize quando os provedores mudarem tabela.
- **Single-user, sem auth** — é uma ferramenta local/self-host, não um SaaS multi-tenant.
- **Índice em `.data/knowledge.json`** — texto bruto persistido; vetores derivados em memória com
  cache, então mudar o tokenizador jamais deixa índice defasado.

## Testando

```bash
npm run typecheck              # tsc --noEmit (strict)
npm run build                  # Next build de produção
node scripts/smoke.mjs         # 12 verificações ponta a ponta contra o servidor de pé
```

O smoke test sobe cada template do Hub pelo engine, verifica ingestão/busca/filtro por coleção no
RAG e confirma que grafos com ciclo são rejeitados.

---

## Licença

Apache-2.0, o mesmo do [Giselle original](https://github.com/giselles-ai/giselle) (ROUTE06, Inc.).
Este repositório é uma adaptação independente e não é afiliado ao projeto upstream.
