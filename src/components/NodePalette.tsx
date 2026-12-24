"use client";

import { NODE_DEFS, PALETTE_ORDER } from "@/lib/nodeDefs";
import { useStudio } from "@/lib/store";

export function NodePalette() {
  const addNode = useStudio((s) => s.addNode);

  return (
    <aside className="w-[214px] shrink-0 border-r border-border bg-panel flex flex-col">
      <div className="px-3 py-2.5 border-b border-border">
        <h2 className="text-[11px] uppercase tracking-wider text-muted font-semibold">Blocos</h2>
        <p className="text-[11px] text-slate-600 mt-0.5">arraste ou clique para inserir</p>
      </div>

      <div className="p-2 space-y-1.5 overflow-y-auto">
        {PALETTE_ORDER.map((kind) => {
          const def = NODE_DEFS[kind];
          return (
            <button
              key={kind}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData("application/giselle-node", kind);
                e.dataTransfer.effectAllowed = "move";
              }}
              onClick={() => addNode(kind)}
              className="w-full text-left rounded-lg border border-border bg-panel2 px-2.5 py-2 hover:border-slate-600 hover:bg-[#1e2430] active:scale-[0.99] transition-all cursor-grab"
              title={def.blurb}
            >
              <div className="flex items-center gap-2">
                <span
                  className="grid place-items-center h-6 w-6 rounded-md text-[13px] shrink-0"
                  style={{ background: `${def.accent}1f`, color: def.accent, border: `1px solid ${def.accent}40` }}
                >
                  {def.icon}
                </span>
                <span className="text-[13px] font-medium">{def.title}</span>
              </div>
              <p className="mt-1 text-[11px] leading-snug text-slate-500">{def.blurb}</p>
              <div className="mt-1.5 flex gap-1">
                {def.inputs.map((p) => (
                  <span key={p.handle} className="chip">← {p.label}</span>
                ))}
                {def.outputs.map((p) => (
                  <span key={p.handle} className="chip">→ {p.label}</span>
                ))}
              </div>
            </button>
          );
        })}
      </div>

      <div className="mt-auto p-3 border-t border-border">
        <p className="text-[11px] leading-relaxed text-slate-600">
          Dica: conecte <span className="text-slate-400">Entrada → LLM</span> e use{" "}
          <code className="text-accent2">{"{{prompt}}"}</code> /{" "}
          <code className="text-accent2">{"{{context}}"}</code> no template.
        </p>
      </div>
    </aside>
  );
}
