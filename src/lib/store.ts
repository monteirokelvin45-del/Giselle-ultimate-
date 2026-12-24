"use client";

import {
  applyEdgeChanges,
  applyNodeChanges,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
} from "@xyflow/react";
import { create } from "zustand";
import { NODE_DEFS } from "./nodeDefs";
import { TEMPLATES } from "./templates";
import type {
  CostBreakdown,
  GNodeData,
  InputValues,
  NodeKind,
  NodeStatus,
  RunEvent,
  WorkflowGraph,
} from "./types";

export type FlowNode = Node<GNodeData, NodeKind>;
export type FlowEdge = Edge;

const STORAGE_KEY = "giselle-ultimate:workflow:v1";

let seq = 0;
function uid(prefix = "n"): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq}`;
}

export function toFlowNode(n: WorkflowGraph["nodes"][number]): FlowNode {
  const def = NODE_DEFS[n.kind];
  if (!def) {
    // unknown node type (e.g. a file produced by a newer version) — skip safely
    console.warn(`[giselle] tipo de nó desconhecido ignorado: ${String(n.kind)}`);
    return {
      id: n.id,
      type: "transform",
      position: n.position ?? { x: 0, y: 0 },
      data: {
        label: `${n.label} (ignorado)`,
        kind: "transform",
        config: { ...NODE_DEFS.transform.defaults },
        status: "idle",
      },
    };
  }
  return {
    id: n.id,
    type: n.kind,
    position: n.position ?? { x: 0, y: 0 },
    data: {
      label: n.label,
      kind: n.kind,
      config: { ...def.defaults, ...n.config },
      status: "idle",
    },
  };
}

export function fromFlowNode(n: FlowNode): WorkflowGraph["nodes"][number] {
  return {
    id: n.id,
    kind: n.data.kind,
    label: n.data.label,
    config: n.data.config,
    position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
  };
}

export function graphFromState(nodes: FlowNode[], edges: FlowEdge[], name: string): WorkflowGraph {
  return {
    name,
    nodes: nodes.map(fromFlowNode),
    edges: edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      targetHandle: (e.targetHandle as string) ?? undefined,
    })),
  };
}

interface RunState {
  active: boolean;
  runId?: string;
  startedAt?: number;
  finishedAt?: number;
  log: string[];
  cost?: CostBreakdown;
  outputs: Record<string, string>;
  error?: string;
}

interface StudioState {
  name: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
  selectedId: string | null;
  inputs: InputValues;
  run: RunState;
  hydrated: boolean;

  /* graph editing */
  setName: (name: string) => void;
  addNode: (kind: NodeKind, position?: { x: number; y: number }) => string;
  onNodesChange: (changes: NodeChange<FlowNode>[]) => void;
  onEdgesChange: (changes: EdgeChange<FlowEdge>[]) => void;
  connect: (params: { source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null }) => void;
  select: (id: string | null) => void;
  updateConfig: (id: string, patch: Record<string, unknown>) => void;
  updateLabel: (id: string, label: string) => void;
  removeNode: (id: string) => void;
  clearAll: () => void;

  /* persistence / templates */
  loadTemplate: (templateId: string) => void;
  replaceGraph: (g: WorkflowGraph) => void;
  currentGraph: () => WorkflowGraph;
  exportJson: () => string;
  importJson: (raw: string) => { ok: boolean; error?: string };
  hydrate: () => void;

  /* inputs & run */
  setInput: (nodeId: string, value: string) => void;
  applyEvent: (ev: RunEvent) => void;
  resetRun: () => void;
  beginRun: () => void;
  endRun: () => void;
  setNodeStatus: (id: string, status: NodeStatus) => void;
}

const emptyRun: RunState = { active: false, log: [], outputs: {} };

function graphFromTemplate(id: string): WorkflowGraph {
  const t = TEMPLATES.find((x) => x.id === id) ?? TEMPLATES[0];
  return t.build();
}

export const useStudio = create<StudioState>((set, get) => ({
  name: "Fluxo sem título",
  nodes: [],
  edges: [],
  selectedId: null,
  inputs: {},
  run: { ...emptyRun },
  hydrated: false,

  setName: (name) => set({ name }),

  addNode: (kind, position) => {
    const id = uid(kind);
    const def = NODE_DEFS[kind];
    const count = get().nodes.filter((n) => n.data.kind === kind).length;
    const node: FlowNode = {
      id,
      type: kind,
      position: position ?? { x: 80 + count * 240, y: 80 + (count % 2) * 120 },
      data: {
        label: `${def.title} ${count + 1}`.trim(),
        kind,
        config: { ...def.defaults },
        status: "idle",
      },
      selected: true,
    };
    set((s) => ({
      nodes: [...s.nodes.map((n) => ({ ...n, selected: false })), node],
      selectedId: id,
    }));
    return id;
  },

  onNodesChange: (changes) =>
    set((s) => {
      const nodes = applyNodeChanges(changes, s.nodes);
      const sel = changes.find((c) => c.type === "select" && c.selected) as
        | { id: string }
        | undefined;
      return {
        nodes,
        selectedId: sel?.id ?? (changes.some((c) => c.type === "remove") ? null : s.selectedId),
      };
    }),

  onEdgesChange: (changes) => set((s) => ({ edges: applyEdgeChanges(changes, s.edges) })),

  connect: ({ source, target, targetHandle }) => {
    if (source === target) return;
    const id = `e-${source}-${target}-${targetHandle ?? "in"}`;
    set((s) => {
      if (s.edges.some((e) => e.id === id)) return s;
      return {
        edges: [
          ...s.edges,
          {
            id,
            source,
            target,
            targetHandle: targetHandle ?? "in",
            animated: false,
            style: { strokeWidth: 2, stroke: "#2b3444" },
          },
        ],
      };
    });
  },

  select: (selectedId) =>
    set((s) => ({
      selectedId,
      nodes: s.nodes.map((n) => ({ ...n, selected: n.id === selectedId })),
    })),

  updateConfig: (id, patch) =>
    set((s) => ({
      nodes: s.nodes.map((n) =>
        n.id === id ? { ...n, data: { ...n.data, config: { ...n.data.config, ...patch } } } : n,
      ),
    })),

  updateLabel: (id, label) =>
    set((s) => ({ nodes: s.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, label } } : n)) })),

  removeNode: (id) =>
    set((s) => ({
      nodes: s.nodes.filter((n) => n.id !== id),
      edges: s.edges.filter((e) => e.source !== id && e.target !== id),
      selectedId: s.selectedId === id ? null : s.selectedId,
    })),

  clearAll: () => set({ nodes: [], edges: [], selectedId: null, inputs: {}, run: { ...emptyRun } }),

  loadTemplate: (templateId) => get().replaceGraph(graphFromTemplate(templateId)),

  replaceGraph: (g) =>
    set({
      name: g.name,
      nodes: g.nodes.map(toFlowNode),
      edges: g.edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        targetHandle: e.targetHandle ?? "in",
        style: { strokeWidth: 2, stroke: "#2b3444" },
      })),
      selectedId: null,
      inputs: {},
      run: { ...emptyRun },
    }),

  currentGraph: () => graphFromState(get().nodes, get().edges, get().name),

  exportJson: () => JSON.stringify(get().currentGraph(), null, 2),

  importJson: (raw) => {
    try {
      const parsed = JSON.parse(raw) as WorkflowGraph;
      if (!parsed || !Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) {
        return { ok: false, error: "JSON precisa ter campos nodes[] e edges[]." };
      }
      const bad = parsed.nodes.filter((n) => !NODE_DEFS[n.kind]);
      if (bad.length) return { ok: false, error: `Tipo de nó desconhecido: ${bad[0].kind}` };
      get().replaceGraph(parsed);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "JSON inválido" };
    }
  },

  hydrate: () => {
    if (get().hydrated) return;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const g = JSON.parse(raw) as WorkflowGraph;
        if (Array.isArray(g.nodes)) {
          set({ hydrated: true, name: g.name ?? "Fluxo", nodes: g.nodes.map(toFlowNode), edges: (g.edges ?? []).map((e) => ({ ...e, style: { strokeWidth: 2, stroke: "#2b3444" } })) });
          return;
        }
      }
    } catch {
      /* ignore corrupt storage */
    }
    get().loadTemplate("research");
    set({ hydrated: true });
  },

  setInput: (nodeId, value) => set((s) => ({ inputs: { ...s.inputs, [nodeId]: value } })),

  setNodeStatus: (id, status) =>
    set((s) => ({ nodes: s.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, status } } : n)) })),

  resetRun: () =>
    set((s) => ({
      run: { ...emptyRun },
      nodes: s.nodes.map((n) => ({
        ...n,
        data: { ...n.data, status: "idle" as NodeStatus, output: undefined, error: undefined, usage: undefined },
      })),
    })),

  beginRun: () =>
    set((s) => ({
      run: { active: true, startedAt: Date.now(), log: [], outputs: {} },
      nodes: s.nodes.map((n) => ({
        ...n,
        data: { ...n.data, status: "queued" as NodeStatus, output: "", error: undefined },
      })),
    })),

  endRun: () =>
    set((s) => ({
      run: {
        ...s.run,
        active: false,
        finishedAt: Date.now(),
        log: [
          ...s.run.log,
          s.run.error ? `✖ ${s.run.error}` : `✔ concluído em ${(((s.run.finishedAt ?? Date.now()) - (s.run.startedAt ?? Date.now())) / 1000).toFixed(1)}s`,
        ],
      },
    })),

  applyEvent: (ev) => {
    const s = get();
    switch (ev.type) {
      case "run:start":
        set({
          run: {
            ...s.run,
            runId: ev.runId,
            log: [...s.run.log, `▶ run ${ev.runId} · ${ev.order.length} nós`],
          },
        });
        return;
      case "node:start":
        set({
          nodes: s.nodes.map((n) =>
            n.id === ev.nodeId
              ? { ...n, data: { ...n.data, status: "running", output: "" } }
              : n,
          ),
        });
        return;
      case "node:token":
        set({
          nodes: s.nodes.map((n) =>
            n.id === ev.nodeId
              ? { ...n, data: { ...n.data, output: (n.data.output ?? "") + ev.text } }
              : n,
          ),
        });
        return;
      case "node:done": {
        const label = s.nodes.find((n) => n.id === ev.nodeId)?.data.label ?? ev.nodeId;
        set({
          nodes: s.nodes.map((n) =>
            n.id === ev.nodeId
              ? { ...n, data: { ...n.data, status: "done", output: ev.output, usage: ev.usage } }
              : n,
          ),
          run: { ...s.run, log: [...s.run.log, `✔ ${label} · ${ev.output.length} chars`] },
        });
        return;
      }
      case "node:error": {
        const label = s.nodes.find((n) => n.id === ev.nodeId)?.data.label ?? ev.nodeId;
        set({
          nodes: s.nodes.map((n) =>
            n.id === ev.nodeId
              ? { ...n, data: { ...n.data, status: "error", error: ev.error } }
              : n,
          ),
          run: { ...s.run, log: [...s.run.log, `✖ ${label}: ${ev.error}`] },
        });
        return;
      }
      case "run:done":
        set({ run: { ...s.run, cost: ev.cost, outputs: ev.outputs } });
        return;
      case "run:error":
        set({ run: { ...s.run, error: ev.error } });
        return;
    }
  },
}));

/** Debounced persistence of the current workflow. */
export function persist(state: Pick<StudioState, "name" | "nodes" | "edges">) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(graphFromState(state.nodes, state.edges, state.name)));
  } catch {
    /* quota / private mode */
  }
}
