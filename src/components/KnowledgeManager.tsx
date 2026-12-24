"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

interface Doc {
  id: string;
  name: string;
  chars: number;
  chunks: number;
  createdAt: string;
}

interface Hit {
  chunkId: string;
  docName: string;
  text: string;
  score: number;
}

const SAMPLES: { name: string; text: string }[] = [
  {
    name: "Guia do produto (exemplo)",
    text: `A plataforma Giselle permite compor fluxos de IA num canvas sem escrever código de infraestrutura.

Princípios de design: (1) transparência — todo prompt é visível e editável; (2) custo explícito — cada nó reporta tokens e preço; (3) local primeiro — nada obriga o uso de um serviço gerenciado.

Modelos suportados: OpenAI (GPT-4o, GPT-4.1 mini), Anthropic (Claude Haiku, Sonnet e Opus 4.5) e Google (Gemini 2.5 Flash e Pro). A recomendação oficial é usar um modelo económico para triagem e um modelo forte apenas na etapa de síntese final.

Sobre RAG: a recuperação usa chunking por parágrafo com sobreposição de ~120 caracteres e similaridade de cosseno sobre vetores TF-IDF quando não há chave de embeddings. Isso mantém o índice reprodutível e auditável, sem dependência de rede.

Sobre limites: o engine não executa grafos com ciclo. Workflows são serializados em JSON e podem ser versionados no Git.`,
  },
  {
    name: "Política de atendimento (exemplo)",
    text: `Categorias de ticket: billing, bug, feature-request, security, other.

Urgência alta: indisponibilidade total, perda de dados, vulnerabilidade de segurança confirmada, cliente enterprise em contrato renovando.

SLA: resposta inicial em 4 horas para urgência alta em dias úteis; 24 horas para os demais casos. Tickets de security nunca devem ser respondidos por e-mail público — escalar imediatamente para o responsável.

Regra de ouro: nunca prometa data de correção. Informe a janela de revisão mais próxima e o canal de acompanhamento.`,
  },
];

export function KnowledgeManager() {
  const [docs, setDocs] = useState<Doc[]>([]);
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [query, setQuery] = useState("como o RAG local funciona?");
  const [hits, setHits] = useState<Hit[] | null>(null);

  const refresh = useCallback(async () => {
    const r = await fetch("/api/knowledge");
    const d = await r.json();
    setDocs(d.documents ?? []);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const ingest = async (docName: string, docText: string) => {
    setBusy(true);
    setMsg(null);
    const r = await fetch("/api/knowledge", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: docName, text: docText }),
    });
    const d = await r.json();
    setBusy(false);
    if (!r.ok) {
      setMsg(`✖ ${d.error ?? "falha ao indexar"}`);
      return;
    }
    setMsg(`✓ "${d.document.name}" indexado em ${d.document.chunks} chunks`);
    setName("");
    setText("");
    await refresh();
  };

  const search = async () => {
    setBusy(true);
    const r = await fetch("/api/knowledge", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query, topK: 4 }),
    });
    const d = await r.json();
    setHits(d.hits ?? []);
    setBusy(false);
  };

  const remove = async (id: string) => {
    await fetch(`/api/knowledge?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    await refresh();
  };

  const uploadFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      setText(String(reader.result ?? ""));
      if (!name.trim()) setName(file.name.replace(/\.[^.]+$/, ""));
    };
    reader.readAsText(file);
  };

  const totalChunks = docs.reduce((a, d) => a + d.chunks, 0);
  const totalChars = docs.reduce((a, d) => a + d.chars, 0);

  return (
    <div className="min-h-screen bg-bg text-slate-200">
      <header className="border-b border-border bg-panel">
        <div className="mx-auto max-w-6xl px-6 h-14 flex items-center gap-3">
          <Link href="/" className="flex items-center gap-2">
            <span className="h-7 w-7 rounded-lg grid place-items-center text-[13px] font-bold bg-gradient-to-br from-accent to-accent2 text-white">
              G
            </span>
            <span className="font-semibold tracking-tight">
              Giselle<span className="text-accent">-ultimate</span>
            </span>
          </Link>
          <span className="text-muted">/</span>
          <span className="text-[13.5px]">Knowledge Store</span>
          <div className="flex-1" />
          <Link href="/studio" className="btn-primary">
            ← Studio
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-8 grid lg:grid-cols-[1fr_380px] gap-5">
        <section className="space-y-5">
          <div className="card p-5">
            <h2 className="text-[15px] font-semibold">Indexar documento</h2>
            <p className="mt-1 text-[12.5px] text-slate-400">
              Colar texto ou carregar <code>.txt</code> / <code>.md</code>. O chunking usa parágrafos
              (~700 chars) com sobreposição de 120 e indexa por TF-IDF — tudo local.
            </p>
            <div className="mt-4 space-y-3">
              <input
                className="input"
                placeholder="nome do documento"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <textarea
                className="input min-h-[190px] resize-y font-mono text-[12px] leading-relaxed"
                placeholder="cole o conteúdo aqui…"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  className="btn-primary"
                  disabled={busy || !text.trim()}
                  onClick={() => ingest(name || "sem-nome", text)}
                >
                  {busy ? "indexando…" : "Indexar"}
                </button>
                <label className="btn cursor-pointer">
                  carregar arquivo
                  <input
                    type="file"
                    accept=".txt,.md,.markdown,.csv,.json,text/plain"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) uploadFile(f);
                      e.target.value = "";
                    }}
                  />
                </label>
                <span className="text-[11.5px] text-slate-600">{text.length.toLocaleString()} caracteres</span>
                <div className="flex-1" />
                {msg && <span className="text-[12px] text-accent2">{msg}</span>}
              </div>
            </div>

            <div className="mt-4 pt-4 border-t border-border">
              <h3 className="text-[11px] uppercase tracking-wider text-muted font-semibold mb-2">
                Exemplos para testar agora
              </h3>
              <div className="flex flex-wrap gap-2">
                {SAMPLES.map((s) => (
                  <button key={s.name} className="btn !text-[12px]" onClick={() => ingest(s.name, s.text)}>
                    + {s.name}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="card p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-semibold">Documentos</h2>
              <span className="chip">
                {docs.length} docs · {totalChunks} chunks · {totalChars.toLocaleString()} chars
              </span>
            </div>
            {docs.length === 0 ? (
              <p className="mt-3 text-[12.5px] text-slate-500">
                Nada indexado ainda. Use um exemplo acima ou cole seu próprio texto.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-border">
                {docs.map((d) => (
                  <li key={d.id} className="py-2.5 flex items-center gap-3">
                    <span className="text-accent">📄</span>
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-medium truncate">{d.name}</div>
                      <div className="text-[11px] text-slate-600">
                        {d.chunks} chunks · {d.chars.toLocaleString()} caracteres ·{" "}
                        {new Date(d.createdAt).toLocaleDateString("pt-BR")}
                      </div>
                    </div>
                    <button
                      className="btn !text-[11.5px] !py-1 hover:!border-danger/50"
                      onClick={() => remove(d.id)}
                    >
                      remover
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        <aside className="space-y-5">
          <div className="card p-5">
            <h2 className="text-[15px] font-semibold">Testar busca</h2>
            <textarea
              className="input mt-3 min-h-[70px] resize-y text-[12.5px]"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button className="btn-primary mt-2 w-full justify-center" disabled={busy} onClick={search}>
              {busy ? "buscando…" : "🔎 Buscar"}
            </button>

            {hits && (
              <div className="mt-3 space-y-2">
                {hits.length === 0 && (
                  <p className="text-[12px] text-slate-500">
                    Nenhum trecho. Indexe um documento que contenha o assunto.
                  </p>
                )}
                {hits.map((h) => (
                  <div key={h.chunkId} className="rounded-lg border border-border bg-[#0e1118] p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11.5px] font-medium text-accent truncate">{h.docName}</span>
                      <span className="chip shrink-0">{h.score}</span>
                    </div>
                    <p className="mt-1.5 text-[11.5px] leading-relaxed text-slate-400 line-clamp-4">
                      {h.text}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card p-5">
            <h2 className="text-[13px] font-semibold">Como usar num fluxo</h2>
            <ol className="mt-2 space-y-1.5 text-[12px] text-slate-400 leading-relaxed list-decimal list-inside">
              <li>No Studio, arraste um bloco <b>Knowledge</b>.</li>
              <li>Conecte a Entrada na porta <code className="text-accent2">consulta</code>.</li>
              <li>Ligue a saída do Knowledge na porta <code className="text-accent2">contexto</code> do LLM.</li>
              <li>Use <code className="text-accent2">{"{{context}}"}</code> no prompt.</li>
            </ol>
          </div>
        </aside>
      </main>
    </div>
  );
}
