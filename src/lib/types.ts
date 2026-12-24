/**
 * Core domain types for Giselle-ultimate.
 * Mirrors the node-based workflow model used by the upstream Giselle project.
 */

export type NodeKind = "input" | "llm" | "knowledge" | "transform" | "output";

export type NodeStatus = "idle" | "queued" | "running" | "done" | "error";

/** Loosely-typed per-node configuration, validated by nodeDefs. */
export type NodeConfig = Record<string, unknown>;

export interface GNodeData extends Record<string, unknown> {
  label: string;
  kind: NodeKind;
  config: NodeConfig;
  status: NodeStatus;
  output?: string;
  error?: string;
  /** token usage measured at runtime */
  usage?: TokenUsage;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
}

export interface CostBreakdown {
  currency: "USD";
  inputTokens: number;
  outputTokens: number;
  /** cost in USD, fractional */
  total: number;
  byNode: Record<string, number>;
}

/** A workflow graph as exchanged with the execution API. */
export interface WorkflowGraph {
  name: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface GraphNode {
  id: string;
  kind: NodeKind;
  label: string;
  config: NodeConfig;
  /** canvas layout, preserved on export/import */
  position?: { x: number; y: number };
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  /** handle name on the target node (e.g. "prompt", "context") */
  targetHandle?: string;
}

/** Values supplied by the user for every `input` node before a run. */
export type InputValues = Record<string, string>;

/* ------------------------------------------------------------------ */
/* Execution stream events (NDJSON emitted by /api/run)                */
/* ------------------------------------------------------------------ */

export type RunEvent =
  | { type: "run:start"; runId: string; order: string[] }
  | { type: "node:queued"; nodeId: string }
  | { type: "node:start"; nodeId: string }
  | { type: "node:token"; nodeId: string; text: string }
  | { type: "node:done"; nodeId: string; output: string; usage?: TokenUsage }
  | { type: "node:error"; nodeId: string; error: string }
  | { type: "run:done"; cost: CostBreakdown; outputs: Record<string, string> }
  | { type: "run:error"; error: string };

/* ------------------------------------------------------------------ */
/* Knowledge store                                                     */
/* ------------------------------------------------------------------ */

export interface KbDocument {
  id: string;
  name: string;
  createdAt: string;
  /** raw text the user pasted / uploaded */
  text: string;
  chunks: KbChunk[];
}

export interface KbChunk {
  id: string;
  docId: string;
  text: string;
  /** sparse TF-IDF vector (term -> weight); dense vectors when a provider is configured */
  vector: Record<string, number>;
}

export interface SearchHit {
  chunkId: string;
  docId: string;
  docName: string;
  text: string;
  score: number;
}
