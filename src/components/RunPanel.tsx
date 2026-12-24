"use client";

import { useCallback, useRef, useState } from "react";
import { Panel } from "./Inspector";
import { useStudio } from "@/lib/store";
import type { RunEvent } from "@/lib/types";

export function RunPanel({ providersReady }: { providersReady: number }) {
  const nodes = useStudio((s) => s.nodes);
  const inputs = useStudio((s) => s.inputs);
  const setInput = useStudio((s) => s.setInput);
  const run = useStudio((s) => s.run);
  const beginRun = useStudio((s) => s.beginRun);
  const endRun = useStudio((s) => s.endRun);
  const applyEvent = useStudio((s) => s.applyEvent);
  const currentGraph = useStudio((s) => s.currentGraph);
  const [tab, setTab] = useState<"run" | "json">("run");
  const abortRef = useRef<AbortController | null>(null);

  const inputNodes = nodes.filter((n) => n.data.kind === "input");
  const outputEntries = Object.entries(run.outputs);

  const execute = useCallback(async () => {
    const graph = currentGraph();
    if (!graph.nodes.length) return;
    beginRun();
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const res = await fetch("/api/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ graph, inputs }),
        signal: ac.signal,
      });
      if (!res.body) throw new Error("Resposta sem corpo.");
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          try {
            applyEvent(JSON.parse(line) as RunEvent);
          } catch {
            /* ignore partial frames */
          }
        }
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") {
        applyEvent({ type: "run:error", error: (e as Error).message });
      }
    } finally {
      endRun();
      abortRef.current = null;
    }
  }, [applyEvent, beginRun, currentGraph, endRun, inputs]);

  return (
    <Panel title="Execução" className="flex-1">
      <div className="flex gap-1 rounded-lg bg-[#0e1118] border border-border p-0.5">
        {(["run", "json"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`flex-1 rounded-md px-2 py-1 text-[11.5px] font-medium transition-colors ${
              tab === t ? "bg-panel2 text-slate-100" : "text-muted hover:text-slate-300"
            }`}
          >
            {t === "run" ? "Playground" : "JSON / API"}
          </button>
        ))}
      </div>

      {tab === "json" ? (
        <JsonTab />
      ) : (
        <>
          {inputNodes.length === 0 ? (
            <p className="text-[11.5px] text-slate-500">
              Nenhum nó de Entrada no fluxo — adicione um para passar variáveis.
            </p>
          ) : (
            <div className="space-y-2">
              {inputNodes.map((n) => (
                <div key={n.id}>
                  <span className="field-label">
                    {String(n.data.config.name || n.data.label)}
                  </span>
                  <textarea
                    className="input min-h-[54px] resize-y text-[12px]"
                    placeholder={String(n.data.config.placeholder ?? "valor…")}
                    value={inputs[n.id] ?? ""}
                    onChange={(e) => setInput(n.id, e.target.value)}
                  />
                </div>
              ))}
            </div>
          )}

          <div className="flex gap-2">
            <button
              data-run-trigger
              className="btn-primary flex-1 justify-center"
              disabled={run.active || !nodes.length}
              onClick={execute}
            >
              {run.active ? "executando…" : "▶ Executar"}
            </button>
            {run.active && (
              <button className="btn" onClick={() => abortRef.current?.abort()}>
                parar
              </button>
            )}
          </div>

          {providersReady === 0 && (
            <div className="rounded-lg border border-warn/35 bg-warn/10 px-2.5 py-2 text-[11px] leading-relaxed text-warn">
              Nenhum provedor de IA configurado — a execução usa o modo <b>demo</b> (respostas
              determinísticas, custo zerado). Adicione uma chave em <code>.env.local</code> para
              resultados reais.
            </div>
          )}

          <CostCard live={providersReady > 0} />

          {run.log.length > 0 && (
            <div className="rounded-lg border border-border bg-[#0e1118]">
              <h4 className="px-2.5 py-1.5 border-b border-border text-[10px] uppercase tracking-wider text-muted font-semibold">
                Log
              </h4>
              <pre className="max-h-40 overflow-auto p-2.5 text-[11px] leading-relaxed text-slate-400 whitespace-pre-wrap">
                {run.log.join("\n")}
              </pre>
            </div>
          )}

          {outputEntries.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-[10px] uppercase tracking-wider text-muted font-semibold">
                Saídas finais
              </h4>
              {outputEntries.map(([name, text]) => (
                <div key={name} className="rounded-lg border border-ok/30 bg-ok/5">
                  <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-border/70">
                    <span className="text-[11.5px] font-medium text-ok">{name}</span>
                    <button
                      className="btn-ghost !px-1.5 !py-0.5 text-[11px]"
                      onClick={() => navigator.clipboard?.writeText(text)}
                    >
                      copiar
                    </button>
                  </div>
                  <pre className="max-h-64 overflow-auto p-2.5 text-[11.5px] leading-relaxed whitespace-pre-wrap break-words text-slate-200">
                    {text}
                  </pre>
                </div>
              ))}
            </div>
          )}

          {run.error && (
            <div className="rounded-lg border border-danger/40 bg-danger/10 p-2.5 text-[11.5px] text-danger">
              {run.error}
            </div>
          )}
        </>
      )}
    </Panel>
  );
}

function CostCard({ live }: { live: boolean }) {
  const run = useStudio((s) => s.run);
  const nodes = useStudio((s) => s.nodes);
  if (!run.cost) return null;
  const c = run.cost;
  const ms = run.finishedAt && run.startedAt ? run.finishedAt - run.startedAt : null;
  return (
    <div className="rounded-lg border border-accent/35 bg-accent/8 p-2.5">
      <div className="flex items-baseline justify-between">
        <h4 className="text-[10px] uppercase tracking-wider text-muted font-semibold">
          {live ? "Custo da execução" : "Custo projetado"}
        </h4>
        <span className="text-[15px] font-semibold text-accent font-mono">
          ${c.total.toFixed(5)}
        </span>
      </div>
      {!live && (
        <p className="mt-1 text-[10.5px] text-slate-500 leading-snug">
          Modo demo: as respostas são sintéticas, mas a contagem de tokens e a tabela de preço são as
          mesmas da execução real — o valor é uma projeção do que este fluxo custaria.
        </p>
      )}
      <div className="mt-1.5 flex flex-wrap gap-1">
        <span className="chip">{c.inputTokens} tokens ↑</span>
        <span className="chip">{c.outputTokens} tokens ↓</span>
        {ms != null && <span className="chip">{(ms / 1000).toFixed(1)}s</span>}
      </div>
      {Object.entries(c.byNode).filter(([, v]) => v > 0).length > 0 && (
        <ul className="mt-2 space-y-0.5">
          {Object.entries(c.byNode)
            .filter(([, v]) => v > 0)
            .sort((a, b) => b[1] - a[1])
            .map(([id, v]) => (
              <li key={id} className="flex justify-between text-[11px] text-slate-400">
                <span className="truncate">{nodes.find((n) => n.id === id)?.data.label ?? id}</span>
                <span className="font-mono">${v.toFixed(5)}</span>
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}

function JsonTab() {
  const exportJson = useStudio((s) => s.exportJson);
  const [copied, setCopied] = useState(false);
  const json = exportJson();
  return (
    <>
      <p className="text-[11.5px] text-slate-500 leading-relaxed">
        O mesmo JSON é aceito por <code className="text-accent2">POST /api/run</code> — use para
        versionar fluxos no Git ou chamá-los de outro serviço.
      </p>
      <button
        className="btn justify-center"
        onClick={async () => {
          await navigator.clipboard?.writeText(json);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? "✓ copiado" : "copiar workflow"}
      </button>
      <pre className="rounded-lg border border-border bg-[#0e1118] p-2.5 text-[10.5px] leading-relaxed overflow-auto max-h-[420px] text-slate-400 whitespace-pre">
        {json}
      </pre>
    </>
  );
}
