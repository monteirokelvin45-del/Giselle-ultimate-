"use client";

import { ReactFlowProvider } from "@xyflow/react";
import { useEffect } from "react";
import { FlowCanvas } from "./FlowCanvas";
import { Inspector } from "./Inspector";
import { NodePalette } from "./NodePalette";
import { RunPanel } from "./RunPanel";
import { TopBar } from "./TopBar";
import { persist, useStudio } from "@/lib/store";
import type { ProviderId } from "@/lib/models";

export function Studio({ providers }: { providers: Record<ProviderId, boolean> }) {
  const hydrate = useStudio((s) => s.hydrate);
  const hydrated = useStudio((s) => s.hydrated);
  const nodes = useStudio((s) => s.nodes);
  const edges = useStudio((s) => s.edges);
  const name = useStudio((s) => s.name);
  const providersReady = Object.values(providers).filter(Boolean).length;

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  // debounced autosave
  useEffect(() => {
    if (!hydrated) return;
    const t = setTimeout(() => persist({ name, nodes, edges }), 400);
    return () => clearTimeout(t);
  }, [hydrated, name, nodes, edges]);

  // keyboard: ⌘/Ctrl+Enter runs, Esc deselects
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        document.querySelector<HTMLButtonElement>("[data-run-trigger]")?.click();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="h-screen flex flex-col bg-bg text-slate-200">
      <TopBar providers={providers} />
      <div className="flex-1 flex min-h-0">
        <NodePalette />
        <main className="flex-1 min-w-0 relative">
          <ReactFlowProvider>
            <FlowCanvas />
          </ReactFlowProvider>
        </main>
        <div className="w-[302px] shrink-0 border-l border-border bg-panel flex flex-col min-h-0">
          <Inspector providers={providers} className="flex-1" />
          <div className="border-t border-border h-[46%] min-h-[260px] flex flex-col">
            <RunPanel providersReady={providersReady} />
          </div>
        </div>
      </div>
    </div>
  );
}
