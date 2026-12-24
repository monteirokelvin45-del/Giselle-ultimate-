import Link from "next/link";
import { availableProviders } from "@/lib/providers";
import { MODELS, PROVIDER_LABELS, type ProviderId } from "@/lib/models";
import { listDocuments } from "@/lib/rag";
import { TEMPLATES } from "@/lib/templates";

export const dynamic = "force-dynamic";

const FEATURES = [
  {
    icon: "🎨",
    title: "Visual Agent Builder",
    body: "Canvas drag-and-drop com React Flow: arraste blocos, ligue portas tipadas (prompt, contexto, consulta) e veja a saída token a token dentro do nó.",
  },
  {
    icon: "🤖",
    title: "Multi-Model Composition",
    body: "GPT, Claude e Gemini no mesmo fluxo. Cada nó escolhe o modelo ideal para a sua tarefa — custo e qualidade por etapa, não por app.",
  },
  {
    icon: "📁",
    title: "Knowledge Store local",
    body: "RAG auto-contido: chunking + TF-IDF persistido em .data/knowledge.json. Funciona offline, sem Postgres/pgvector, e aceita embeddings densos se houver chave.",
  },
  {
    icon: "⚙️",
    title: "Workflow Engine",
    body: "Ordem topológica, validação de ciclos e stream NDJSON ao vivo. O mesmo contrato serve para a UI e para chamadas HTTP externas.",
  },
  {
    icon: "💰",
    title: "Cost Estimator",
    body: "Preço por 1M tokens de cada modelo: custo da execução, decomposição por nó e contagem de tokens em tempo real.",
  },
  {
    icon: "🚀",
    title: "Template Hub",
    body: "Research Assistant, Code Reviewer multi-modelo, Gerador de PRD e Classificador económico — um clique para carregar e adaptar.",
  },
];

export default async function Home() {
  const ready = new Set(availableProviders());
  const docs = await listDocuments();
  const cheapest = [...MODELS].sort((a, b) => a.priceIn - b.priceIn)[0];

  return (
    <div className="min-h-screen bg-bg text-slate-200">
      <header className="sticky top-0 z-20 border-b border-border/70 bg-bg/80 backdrop-blur">
        <div className="mx-auto max-w-6xl px-6 h-14 flex items-center gap-3">
          <span className="h-7 w-7 rounded-lg grid place-items-center text-[13px] font-bold bg-gradient-to-br from-accent to-accent2 text-white">
            G
          </span>
          <span className="font-semibold tracking-tight">
            Giselle<span className="text-accent">-ultimate</span>
          </span>
          <span className="chip ml-1">open source · self-hosted</span>
          <div className="flex-1" />
          <nav className="flex items-center gap-2">
            <Link href="/knowledge" className="btn">
              Knowledge Store
            </Link>
            <Link href="/studio" className="btn-primary">
              Abrir Studio →
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 pb-24">
        <section className="pt-16 pb-10">
          <p className="text-[13px] text-accent2 font-mono mb-3">
            adaptado de giselles-ai/giselle · Next.js + TypeScript · zero serviços externos
          </p>
          <h1 className="text-4xl sm:text-5xl font-semibold tracking-tight leading-[1.1] max-w-3xl">
            O studio visual para compor{" "}
            <span className="bg-gradient-to-r from-accent to-accent2 bg-clip-text text-transparent">
              fluxos de agentes
            </span>{" "}
            que rodam no seu servidor.
          </h1>
          <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-slate-400">
            Construa, execute e versione workflows de IA num canvas. Multi-modelo, com RAG local,
            streaming ao vivo e medição de custo por nó — tudo numa única app Next.js que clona e
            usa com <code className="text-accent2">npm run dev</code>.
          </p>

          <div className="mt-7 flex flex-wrap items-center gap-3">
            <Link href="/studio" className="btn-primary !px-4 !py-2 !text-[14px]">
              ▶ Abrir Studio
            </Link>
            <Link href="/knowledge" className="btn !px-4 !py-2 !text-[14px]">
              📚 Indexar documentos
            </Link>
            <div className="flex items-center gap-1.5 pl-2">
              {(["openai", "anthropic", "google"] as ProviderId[]).map((p) => (
                <span
                  key={p}
                  className={`chip ${ready.has(p) ? "!text-ok !border-ok/40" : ""}`}
                  title={ready.has(p) ? "chave configurada" : "sem chave — modo demo"}
                >
                  {ready.has(p) ? "●" : "○"} {PROVIDER_LABELS[p]}
                </span>
              ))}
            </div>
          </div>

          {!ready.size && (
            <div className="mt-5 rounded-xl border border-warn/30 bg-warn/8 px-4 py-3 text-[13px] text-warn max-w-2xl">
              <b>Nenhuma chave de API detectada — e está tudo bem.</b> O Studio funciona por inteiro
              em modo demo: o engine executa o grafo, faz streaming e calcula custo usando um gerador
              determinístico. Para respostas reais, copie <code>.env.local.example</code> para{" "}
              <code>.env.local</code> e adicione ao menos uma chave.
            </div>
          )}
        </section>

        <section className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-4">
          {FEATURES.map((f) => (
            <article key={f.title} className="card p-4">
              <div className="text-xl">{f.icon}</div>
              <h3 className="mt-2 text-[14px] font-semibold">{f.title}</h3>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-slate-400">{f.body}</p>
            </article>
          ))}
        </section>

        <section className="mt-12 grid lg:grid-cols-[1.15fr_1fr] gap-4">
          <div className="card p-5">
            <h2 className="text-[15px] font-semibold">Execute um fluxo por HTTP</h2>
            <p className="mt-1 text-[12.5px] text-slate-400">
              O mesmo JSON que você edita no canvas é o contrato da API. A resposta é um stream
              NDJSON de eventos.
            </p>
            <pre className="mt-3 rounded-lg bg-[#0e1118] border border-border p-3 text-[11.5px] leading-relaxed overflow-x-auto text-slate-300">
{`curl -N -X POST http://localhost:3000/api/run \\
  -H 'content-type: application/json' \\
  -d '{
    "graph": { "name":"oi", "nodes":[
      {"id":"i","kind":"input","label":"Tema",
       "config":{"name":"tema"}},
      {"id":"l","kind":"llm","label":"LLM",
       "config":{"model":"${cheapest.ref}",
                 "prompt":"Resuma: {{prompt}}"}}
    ], "edges":[{"id":"e1","source":"i","target":"l",
                "targetHandle":"prompt"}]},
    "inputs": { "i": "RAG com TF-IDF" }
  }'`}
            </pre>
            <p className="mt-3 text-[11.5px] text-slate-500 font-mono">
              {"{ type: \"node:token\", nodeId, text } · { type: \"run:done\", cost, outputs }"}
            </p>
          </div>

          <div className="space-y-3">
            <div className="card p-5">
              <h2 className="text-[15px] font-semibold">Estado local</h2>
              <dl className="mt-3 grid grid-cols-2 gap-3 text-[12.5px]">
                <div>
                  <dt className="text-muted text-[11px] uppercase tracking-wider">Modelos</dt>
                  <dd className="text-2xl font-semibold text-accent">{MODELS.length}</dd>
                </div>
                <div>
                  <dt className="text-muted text-[11px] uppercase tracking-wider">Templates</dt>
                  <dd className="text-2xl font-semibold text-accent2">{TEMPLATES.length - 1}</dd>
                </div>
                <div>
                  <dt className="text-muted text-[11px] uppercase tracking-wider">Docs indexados</dt>
                  <dd className="text-2xl font-semibold text-ok">{docs.length}</dd>
                </div>
                <div>
                  <dt className="text-muted text-[11px] uppercase tracking-wider">Provedores</dt>
                  <dd className="text-2xl font-semibold text-slate-200">{ready.size}/3</dd>
                </div>
              </dl>
            </div>

            <div className="card p-5">
              <h2 className="text-[15px] font-semibold">Templates prontos</h2>
              <ul className="mt-3 space-y-2">
                {TEMPLATES.filter((t) => t.id !== "blank").map((t) => (
                  <li key={t.id} className="flex items-center gap-2 text-[12.5px]">
                    <span>{t.icon}</span>
                    <span className="font-medium">{t.name}</span>
                    <span className="text-slate-600 truncate">— {t.description}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section className="mt-12">
          <h2 className="text-[15px] font-semibold mb-3">Como usar em 3 passos</h2>
          <ol className="grid sm:grid-cols-3 gap-3 text-[12.5px]">
            {[
              ["1", "Carregue um template ou arraste blocos no canvas."],
              ["2", "Configure modelo, prompt e portas — {{prompt}}/{{context}} interpolam upstreams."],
              ["3", "Aperte Executar: veja tokens chegarem, custo por nó e exporte o JSON."],
            ].map(([n, t]) => (
              <li key={n} className="card p-4">
                <span className="text-[11px] font-mono text-accent">{n}</span>
                <p className="mt-1.5 text-slate-400 leading-relaxed">{t}</p>
              </li>
            ))}
          </ol>
        </section>
      </main>

      <footer className="border-t border-border/70">
        <div className="mx-auto max-w-6xl px-6 py-6 flex flex-wrap items-center gap-3 text-[12px] text-slate-600">
          <span>Giselle-ultimate</span>
          <span>·</span>
          <span>Apache-2.0 (adaptado do projeto giselles-ai/giselle)</span>
          <div className="flex-1" />
          <Link href="/studio" className="hover:text-slate-300">
            Studio
          </Link>
          <Link href="/knowledge" className="hover:text-slate-300">
            Knowledge
          </Link>
        </div>
      </footer>
    </div>
  );
}
