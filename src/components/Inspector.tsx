"use client";

import { useEffect, useState } from "react";
import { NODE_DEFS } from "@/lib/nodeDefs";
import { MODELS, PROVIDER_LABELS, type ProviderId } from "@/lib/models";
import { useStudio } from "@/lib/store";
import type { NodeKind } from "@/lib/types";

interface KbDoc {
  id: string;
  name: string;
  chars: number;
  chunks: number;
}

export function Inspector({
  providers,
  className,
}: {
  providers: Record<ProviderId, boolean>;
  className?: string;
}) {
  const selectedId = useStudio((s) => s.selectedId);
  const node = useStudio((s) => s.nodes.find((n) => n.id === s.selectedId));
  const updateConfig = useStudio((s) => s.updateConfig);
  const updateLabel = useStudio((s) => s.updateLabel);
  const removeNode = useStudio((s) => s.removeNode);
  const edges = useStudio((s) => s.edges);
  const nodes = useStudio((s) => s.nodes);

  const [docs, setDocs] = useState<KbDoc[]>([]);
  useEffect(() => {
    fetch("/api/knowledge")
      .then((r) => r.json())
      .then((d) => setDocs(d.documents ?? []))
      .catch(() => setDocs([]));
  }, [selectedId]);

  if (!node) {
    return (
      <Panel title="Inspetor" className={className}>
        <p className="text-[12.5px] text-slate-500 leading-relaxed">
          Selecione um nó no canvas para editar modelo, prompt, temperatura e ver a saída em tempo real.
        </p>
        <GraphSummary />
      </Panel>
    );
  }

  const def = NODE_DEFS[node.data.kind as NodeKind];
  const cfg = node.data.config;
  const upstream = edges
    .filter((e) => e.target === node.id)
    .map((e) => ({
      handle: e.targetHandle ?? "in",
      label: nodes.find((n) => n.id === e.source)?.data.label ?? e.source,
    }));
  const downstream = edges.filter((e) => e.source === node.id).length;

  return (
    <Panel title="Inspetor" className={className}>
      <div className="flex items-center gap-2">
        <span
          className="grid place-items-center h-7 w-7 rounded-lg text-sm shrink-0"
          style={{ background: `${def.accent}1f`, color: def.accent, border: `1px solid ${def.accent}40` }}
        >
          {def.icon}
        </span>
        <input
          className="input font-medium"
          value={node.data.label}
          onChange={(e) => updateLabel(node.id, e.target.value)}
        />
      </div>

      <p className="text-[11.5px] text-slate-500 -mt-1">{def.blurb}</p>

      <div className="space-y-3">
        {def.fields.map((f) => {
          const value = cfg[f.key];
          if (f.type === "select" && f.key === "model") {
            return (
              <Field key={f.key} label={f.label} help={f.help}>
                <select
                  className="input"
                  value={String(value ?? "")}
                  onChange={(e) => updateConfig(node.id, { [f.key]: e.target.value })}
                >
                  {(["openai", "anthropic", "google"] as ProviderId[]).map((p) => (
                    <optgroup key={p} label={`${PROVIDER_LABELS[p]}${providers[p] ? "" : " (sem chave)"}`}>
                      {MODELS.filter((m) => m.provider === p).map((m) => (
                        <option key={m.ref} value={m.ref}>
                          {m.label} · ${m.priceIn}/${m.priceOut} por 1M
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <ModelHint modelRef={String(value ?? "")} />
              </Field>
            );
          }
          if (f.type === "select" && f.key === "collection") {
            return (
              <Field key={f.key} label={f.label} help={`${docs.length} documento(s) indexados`}>
                <select
                  className="input"
                  value={String(value ?? "default")}
                  onChange={(e) => updateConfig(node.id, { [f.key]: e.target.value })}
                >
                  <option value="default">todas as coleções</option>
                  {docs.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.chunks} chunks)
                    </option>
                  ))}
                </select>
              </Field>
            );
          }
          if (f.type === "toggle") {
            return (
              <label key={f.key} className="flex items-center justify-between gap-2 cursor-pointer">
                <span className="text-[12px] text-slate-400">{f.label}</span>
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[#7c5cff]"
                  checked={Boolean(value)}
                  onChange={(e) => updateConfig(node.id, { [f.key]: e.target.checked })}
                />
              </label>
            );
          }
          if (f.type === "number") {
            return (
              <Field key={f.key} label={f.label}>
                <input
                  type="number"
                  className="input"
                  min={f.min}
                  max={f.max}
                  step={f.step}
                  value={Number(value ?? 0)}
                  onChange={(e) => updateConfig(node.id, { [f.key]: Number(e.target.value) })}
                />
              </Field>
            );
          }
          if (f.type === "textarea") {
            return (
              <Field key={f.key} label={f.label} help={f.help}>
                <textarea
                  className="input font-mono text-[12px] leading-relaxed min-h-[92px] resize-y"
                  placeholder={f.placeholder}
                  value={String(value ?? "")}
                  onChange={(e) => updateConfig(node.id, { [f.key]: e.target.value })}
                />
              </Field>
            );
          }
          return (
            <Field key={f.key} label={f.label}>
              <input
                className="input"
                placeholder={f.placeholder}
                value={String(value ?? "")}
                onChange={(e) => updateConfig(node.id, { [f.key]: e.target.value })}
              />
            </Field>
          );
        })}
      </div>

      {(upstream.length > 0 || downstream > 0) && (
        <div className="rounded-lg border border-border bg-[#0e1118] p-2.5 space-y-1">
          <h4 className="text-[10px] uppercase tracking-wider text-muted font-semibold">Conexões</h4>
          {upstream.map((u, i) => (
            <div key={i} className="text-[11.5px] text-slate-400">
              <span className="chip mr-1">{u.handle}</span>← {u.label}
            </div>
          ))}
          {downstream > 0 && (
            <div className="text-[11.5px] text-slate-400">→ {downstream} nó(s) abaixo</div>
          )}
        </div>
      )}

      {node.data.output ? (
        <div className="rounded-lg border border-border bg-[#0e1118]">
          <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-border">
            <h4 className="text-[10px] uppercase tracking-wider text-muted font-semibold">Saída</h4>
            <div className="flex items-center gap-1">
              {node.data.usage ? (
                <span className="chip">
                  {node.data.usage.promptTokens}↑ {node.data.usage.completionTokens}↓
                </span>
              ) : null}
              <button
                className="btn-ghost !px-1.5 !py-0.5 text-[11px]"
                onClick={() => navigator.clipboard?.writeText(node.data.output ?? "")}
              >
                copiar
              </button>
            </div>
          </div>
          <pre className="max-h-56 overflow-auto p-2.5 text-[11.5px] leading-relaxed whitespace-pre-wrap break-words text-slate-300">
            {node.data.output}
          </pre>
        </div>
      ) : null}

      {node.data.error ? (
        <div className="rounded-lg border border-danger/40 bg-danger/10 p-2.5 text-[11.5px] text-danger break-words">
          {node.data.error}
        </div>
      ) : null}

      <div className="mt-auto pt-2 flex gap-2">
        <button className="btn w-full justify-center !text-danger !border-danger/30 hover:!bg-danger/10" onClick={() => removeNode(node.id)}>
          Remover nó
        </button>
      </div>
    </Panel>
  );
}

function ModelHint({ modelRef }: { modelRef: string }) {
  const m = MODELS.find((x) => x.ref === modelRef);
  if (!m) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1">
      <span className="chip">{(m.contextWindow / 1000).toFixed(0)}k ctx</span>
      {m.strengths.map((s) => (
        <span key={s} className="chip !text-accent2 !border-accent2/30">{s}</span>
      ))}
    </div>
  );
}

function GraphSummary() {
  const nodes = useStudio((s) => s.nodes);
  const edges = useStudio((s) => s.edges);
  const counts = nodes.reduce<Record<string, number>>((acc, n) => {
    acc[n.data.kind] = (acc[n.data.kind] ?? 0) + 1;
    return acc;
  }, {});
  return (
    <div className="mt-3 rounded-lg border border-border bg-[#0e1118] p-2.5 space-y-1">
      <h4 className="text-[10px] uppercase tracking-wider text-muted font-semibold">Resumo</h4>
      <div className="text-[11.5px] text-slate-400">{nodes.length} nós · {edges.length} ligações</div>
      <div className="flex flex-wrap gap-1 pt-1">
        {Object.entries(counts).map(([k, v]) => (
          <span key={k} className="chip">{NODE_DEFS[k as NodeKind]?.title ?? k}: {v}</span>
        ))}
      </div>
    </div>
  );
}

export function Panel({
  title,
  children,
  className,
}: {
  title: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex flex-col min-h-0 ${className ?? ""}`}>
      <div className="px-3 py-2.5 border-b border-border shrink-0">
        <h2 className="text-[11px] uppercase tracking-wider text-muted font-semibold">{title}</h2>
      </div>
      <div className="p-3 space-y-3 overflow-y-auto flex flex-col flex-1">{children}</div>
    </div>
  );
}

function Field({ label, help, children }: { label: string; help?: string; children: React.ReactNode }) {
  return (
    <div>
      <span className="field-label">{label}</span>
      {children}
      {help ? <p className="mt-1 text-[10.5px] text-slate-600">{help}</p> : null}
    </div>
  );
}
