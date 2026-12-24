import type { GraphEdge, GraphNode, WorkflowGraph } from "./types";

/** Graph helpers: validation + topological ordering for the execution engine. */

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

export function validateGraph(graph: WorkflowGraph): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (graph.nodes.length === 0) {
    errors.push("O fluxo está vazio — arraste um nó para começar.");
    return { ok: false, errors, warnings };
  }

  const ids = new Set<string>();
  for (const n of graph.nodes) {
    if (ids.has(n.id)) errors.push(`IDs duplicados: ${n.id}`);
    ids.add(n.id);
  }

  for (const e of graph.edges) {
    if (!ids.has(e.source)) errors.push(`Aresta ${e.id} aponta para origem inexistente.`);
    if (!ids.has(e.target)) errors.push(`Aresta ${e.id} aponta para destino inexistente.`);
  }

  const hasInput = graph.nodes.some((n) => n.kind === "input");
  const hasOutput = graph.nodes.some((n) => n.kind === "output");
  if (!hasInput) warnings.push("Nenhum nó de Entrada: o fluxo não receberá variáveis.");
  if (!hasOutput) warnings.push("Nenhum nó de Saída: marque um nó final como Saída.");

  const orphans = graph.nodes.filter(
    (n) => n.kind !== "input" && !graph.edges.some((e) => e.target === n.id),
  );
  if (orphans.length) {
    warnings.push(`Sem conexão de entrada: ${orphans.map((o) => o.label).join(", ")}`);
  }

  if (hasCycle(graph.nodes, graph.edges)) {
    errors.push("O grafo tem ciclo — o motor não executa fluxos recorrentes (ainda).");
  }

  return { ok: errors.length === 0, errors, warnings };
}

export function hasCycle(nodes: GraphNode[], edges: GraphEdge[]): boolean {
  const adj = new Map<string, string[]>();
  for (const n of nodes) adj.set(n.id, []);
  for (const e of edges) adj.get(e.source)?.push(e.target);

  const state = new Map<string, 0 | 1 | 2>();
  const visit = (id: string): boolean => {
    const s = state.get(id);
    if (s === 1) return true;
    if (s === 2) return false;
    state.set(id, 1);
    for (const next of adj.get(id) ?? []) if (visit(next)) return true;
    state.set(id, 2);
    return false;
  };

  for (const n of nodes) if (visit(n.id)) return true;
  return false;
}

/** Kahn's algorithm — returns node ids in execution order. */
export function topoOrder(nodes: GraphNode[], edges: GraphEdge[]): string[] {
  const indeg = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const n of nodes) {
    indeg.set(n.id, 0);
    adj.set(n.id, []);
  }
  for (const e of edges) {
    if (!indeg.has(e.source) || !indeg.has(e.target)) continue;
    adj.get(e.source)!.push(e.target);
    indeg.set(e.target, (indeg.get(e.target) ?? 0) + 1);
  }

  // deterministic: sort the zero-indegree frontier by original node order
  const order: string[] = [];
  let frontier = nodes.filter((n) => (indeg.get(n.id) ?? 0) === 0).map((n) => n.id);
  while (frontier.length) {
    const next: string[] = [];
    for (const id of frontier) {
      order.push(id);
      for (const child of adj.get(id) ?? []) {
        const d = (indeg.get(child) ?? 1) - 1;
        indeg.set(child, d);
        if (d === 0) next.push(child);
      }
    }
    frontier = nodes.filter((n) => next.includes(n.id)).map((n) => n.id);
  }
  return order;
}

/** Direct upstream node ids of a node. */
export function incoming(nodes: GraphNode[], edges: GraphEdge[], id: string): GraphEdge[] {
  return edges.filter((e) => e.target === id);
}

export function outgoing(edges: GraphEdge[], id: string): GraphEdge[] {
  return edges.filter((e) => e.source === id);
}
