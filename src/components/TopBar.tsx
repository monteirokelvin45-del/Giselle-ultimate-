"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { validateGraph } from "@/lib/graph";
import { PROVIDER_ENV_KEYS, PROVIDER_LABELS, type ProviderId } from "@/lib/models";
import { useStudio } from "@/lib/store";
import { TEMPLATES } from "@/lib/templates";

export function TopBar({
  providers,
}: {
  providers: Record<ProviderId, boolean>;
}) {
  const name = useStudio((s) => s.name);
  const setName = useStudio((s) => s.setName);
  const nodes = useStudio((s) => s.nodes);
  const edges = useStudio((s) => s.edges);
  const loadTemplate = useStudio((s) => s.loadTemplate);
  const importJson = useStudio((s) => s.importJson);
  const exportJson = useStudio((s) => s.exportJson);
  const [showTemplates, setShowTemplates] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const issues = validateGraph({ name, nodes: nodes.map((n) => ({ id: n.id, kind: n.data.kind, label: n.data.label, config: n.data.config })), edges: edges.map((e) => ({ id: e.id, source: e.source, target: e.target, targetHandle: (e.targetHandle as string) ?? undefined })) });
  const readyProviders = Object.values(providers).filter(Boolean).length;

  const notify = (msg: string) => {
    setFlash(msg);
    setTimeout(() => setFlash(null), 2200);
  };

  const doImport = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const r = importJson(String(reader.result ?? ""));
      notify(r.ok ? "✓ workflow importado" : `✖ ${r.error}`);
    };
    reader.readAsText(file);
  };

  return (
    <header className="h-[54px] shrink-0 border-b border-border bg-panel flex items-center gap-3 px-3">
      <Link href="/" className="flex items-center gap-2 pr-2 shrink-0">
        <span className="h-7 w-7 rounded-lg grid place-items-center text-[13px] font-bold bg-gradient-to-br from-accent to-accent2 text-white">
          G
        </span>
        <span className="text-[14px] font-semibold tracking-tight">
          Giselle<span className="text-accent">-ultimate</span>
        </span>
      </Link>

      <div className="h-6 w-px bg-border shrink-0" />

      <input
        className="bg-transparent text-[13.5px] font-medium outline-none border-b border-transparent focus:border-accent w-[220px] min-w-0"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="nome do fluxo"
      />

      <span
        className={`chip shrink-0 ${
          issues.errors.length
            ? "!text-danger !border-danger/40"
            : issues.warnings.length
              ? "!text-warn !border-warn/40"
              : "!text-ok !border-ok/40"
        }`}
        title={[...issues.errors, ...issues.warnings].join("\n")}
      >
        {issues.errors.length ? `⛔ ${issues.errors.length} erro(s)` : issues.warnings.length ? `⚠ ${issues.warnings.length} aviso(s)` : "✓ válido"}
      </span>

      <div className="flex-1" />

      {flash && <span className="text-[12px] text-accent2 shrink-0">{flash}</span>}

      <div className="hidden lg:flex items-center gap-1 shrink-0" title="Provedores com chave de API">
        {(["openai", "anthropic", "google"] as ProviderId[]).map((p) => (
          <span
            key={p}
            className={`chip ${providers[p] ? "!text-ok !border-ok/40" : "!text-slate-600"}`}
            title={`${PROVIDER_LABELS[p]} — ${providers[p] ? "chave configurada" : `defina ${PROVIDER_ENV_KEYS[p]}`}`}
          >
            {providers[p] ? "●" : "○"} {PROVIDER_LABELS[p]}
          </span>
        ))}
        {readyProviders === 0 && <span className="chip !text-warn !border-warn/40">modo demo</span>}
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <Link href="/knowledge" className="btn">
          📚 Knowledge
        </Link>
        <button className="btn" onClick={() => setShowTemplates((v) => !v)}>
          ✦ Templates
        </button>
        <button className="btn" onClick={() => fileRef.current?.click()}>
          Importar
        </button>
        <button
          className="btn"
          onClick={() => {
            const blob = new Blob([exportJson()], { type: "application/json" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `${name.replace(/\s+/g, "-").toLowerCase() || "workflow"}.json`;
            a.click();
            URL.revokeObjectURL(url);
            notify("✓ exportado");
          }}
        >
          Exportar
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) doImport(f);
            e.target.value = "";
          }}
        />
      </div>

      {showTemplates && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setShowTemplates(false)} />
          <div className="absolute right-3 top-[54px] z-50 w-[420px] max-h-[70vh] overflow-auto rounded-xl border border-border bg-panel shadow-2xl shadow-black/60">
            <div className="px-3 py-2.5 border-b border-border flex items-center justify-between">
              <h3 className="text-[11px] uppercase tracking-wider text-muted font-semibold">
                Template Hub
              </h3>
              <button className="btn-ghost !px-1.5 !py-0.5" onClick={() => setShowTemplates(false)}>
                ✕
              </button>
            </div>
            <div className="p-2 grid gap-2">
              {TEMPLATES.map((t) => (
                <button
                  key={t.id}
                  onClick={() => {
                    loadTemplate(t.id);
                    setShowTemplates(false);
                    notify(`✓ ${t.name}`);
                  }}
                  className="text-left rounded-lg border border-border bg-panel2 px-3 py-2.5 hover:border-accent/60 hover:bg-[#1c2130] transition-colors"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-base">{t.icon}</span>
                    <span className="text-[13px] font-medium flex-1">{t.name}</span>
                  </div>
                  <p className="mt-1 text-[11.5px] text-slate-500 leading-snug">{t.description}</p>
                  <div className="mt-1.5 flex gap-1">
                    {t.tags.map((tag) => (
                      <span key={tag} className="chip">{tag}</span>
                    ))}
                  </div>
                </button>
              ))}
            </div>
            <p className="px-3 py-2 border-t border-border text-[11px] text-slate-600">
              Trocar de template substitui o fluxo atual. Exporte antes se quiser guardá-lo.
            </p>
          </div>
        </>
      )}
    </header>
  );
}
