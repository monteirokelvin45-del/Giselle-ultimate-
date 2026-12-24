/**
 * Workflow execution engine.
 * Consumes a graph, walks it in topological order, and emits RunEvents that the
 * UI replays live (queued → running → token stream → done), exactly like the
 * upstream Giselle playground.
 */
import { estimateCost, estimateTokens, findModel } from "./models";
import { formatHits, queryKnowledge } from "./rag";
import { streamGenerate } from "./providers";
import type {
  CostBreakdown,
  GraphNode,
  InputValues,
  RunEvent,
  WorkflowGraph,
} from "./types";

const DEFAULT_LLM_MODEL = process.env.GISELLE_DEFAULT_MODEL?.trim() || "openai:gpt-4o-mini";

export interface RunOptions {
  graph: WorkflowGraph;
  inputs: InputValues;
  signal?: AbortSignal;
}

export async function* runWorkflow(opts: RunOptions): AsyncGenerator<RunEvent> {
  const { graph, inputs, signal } = opts;
  const runId = `run-${Date.now().toString(36)}`;
  const order = topoIds(graph);
  const outputs = new Map<string, string>();
  const cost: CostBreakdown = {
    currency: "USD",
    inputTokens: 0,
    outputTokens: 0,
    total: 0,
    byNode: {},
  };
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));

  // The inner LLM call streams deltas; we buffer them here and flush them into
  // the generator so the UI can render a live typewriter effect.
  const tokenQueue: { nodeId: string; text: string }[] = [];
  let flushResolve: (() => void) | null = null;

  yield { type: "run:start", runId, order };

  for (const id of order) {
    const node = nodeById.get(id)!;
    yield { type: "node:start", nodeId: id };
    try {
      const runPromise = runNode(
        node,
        graph,
        outputs,
        inputs,
        signal,
        (nodeId, text) => {
          tokenQueue.push({ nodeId, text });
          flushResolve?.();
        },
      );

      // Interleave: await completion while draining tokens as they arrive.
      let settled = false;
      let result: NodeRunResult | undefined;
      let failure: unknown;
      runPromise
        .then((r) => {
          result = r;
        })
        .catch((e) => {
          failure = e;
        })
        .finally(() => {
          settled = true;
          flushResolve?.();
        });

      while (!settled || tokenQueue.length) {
        if (tokenQueue.length === 0) {
          await new Promise<void>((resolve) => {
            flushResolve = resolve;
          });
          flushResolve = null;
          continue;
        }
        const t = tokenQueue.shift()!;
        yield { type: "node:token", nodeId: t.nodeId, text: t.text };
      }

      if (failure) throw failure;
      const { text, promptTokens, completionTokens, modelRef } = result!;

      outputs.set(id, text);
      cost.inputTokens += promptTokens;
      cost.outputTokens += completionTokens;
      const c = modelRef ? estimateCost(modelRef, promptTokens, completionTokens) : 0;
      cost.total += c;
      cost.byNode[id] = Number(((cost.byNode[id] ?? 0) + c).toFixed(6));
      yield {
        type: "node:done",
        nodeId: id,
        output: text,
        usage: { promptTokens, completionTokens },
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      yield { type: "node:error", nodeId: id, error: message };
      yield { type: "run:error", error: `Falhou no nó "${node.label}": ${message}` };
      return;
    }
  }

  const finalOutputs: Record<string, string> = {};
  for (const n of graph.nodes) {
    if (n.kind === "output" && outputs.has(n.id)) finalOutputs[n.label] = outputs.get(n.id)!;
  }
  if (Object.keys(finalOutputs).length === 0) {
    const last = order[order.length - 1];
    if (last && outputs.has(last)) finalOutputs[nodeById.get(last)!.label] = outputs.get(last)!;
  }

  cost.total = Number(cost.total.toFixed(6));
  yield { type: "run:done", cost, outputs: finalOutputs };
}

/* --------------------------- per-node dispatch ----------------------- */

interface NodeRunResult {
  text: string;
  promptTokens: number;
  completionTokens: number;
  modelRef?: string;
}

type EmitToken = (nodeId: string, text: string) => void;

async function runNode(
  node: GraphNode,
  graph: WorkflowGraph,
  outputs: Map<string, string>,
  inputs: InputValues,
  signal: AbortSignal | undefined,
  emitToken: EmitToken,
): Promise<NodeRunResult> {
  const upstream = collectUpstream(node.id, graph, outputs);

  switch (node.kind) {
    case "input": {
      const name = String(node.config.name ?? node.label);
      const val = inputs[node.id] ?? inputs[name] ?? String(node.config.placeholder ?? "");
      return { text: val, promptTokens: 0, completionTokens: 0 };
    }

    case "knowledge": {
      const topK = Number(node.config.topK ?? 4);
      const queryTemplate = String(node.config.query ?? "");
      const query = queryTemplate
        ? interpolate(queryTemplate, node, graph, outputs, inputs)
        : upstream.text || node.label;
      const collection = String(node.config.collection ?? "default");
      const hits = await queryKnowledge(query, topK, collection);
      const text = formatHits(hits, node.config.asBulletList !== false);
      return { text, promptTokens: estimateTokens(query), completionTokens: estimateTokens(text) };
    }

    case "transform": {
      const tpl = String(node.config.template ?? "{{in}}");
      let text = interpolate(tpl, node, graph, outputs, inputs);
      text = applyOp(text, String(node.config.op ?? "none"));
      return { text, promptTokens: 0, completionTokens: 0 };
    }

    case "llm": {
      const ref = String(node.config.model ?? DEFAULT_LLM_MODEL);
      const model = findModel(ref);
      if (!model) throw new Error(`Modelo desconhecido: ${ref}`);
      const prompt = buildPrompt(node, graph, outputs, inputs, upstream);
      const system = String(node.config.system ?? "");
      let text = "";
      let promptTokens = 0;
      let completionTokens = 0;
      const gen = streamGenerate({
        provider: model.provider,
        modelId: model.modelId,
        system,
        prompt,
        temperature: Number(node.config.temperature ?? 0.7),
        maxTokens: Number(node.config.maxTokens ?? 1024),
        signal,
      });
      for (;;) {
        const step = await gen.next();
        if (step.done) {
          const r = step.value;
          text = r.text;
          promptTokens = r.promptTokens;
          completionTokens = r.completionTokens;
          break;
        }
        text += step.value;
        emitToken(node.id, step.value);
      }
      return {
        text,
        promptTokens: promptTokens || estimateTokens(prompt),
        completionTokens: completionTokens || estimateTokens(text),
        modelRef: ref,
      };
    }

    case "output": {
      const text = upstream.text || "(vazio)";
      const fmt = String(node.config.format ?? "markdown");
      if (fmt === "json") return { text: JSON.stringify({ result: text }, null, 2), promptTokens: 0, completionTokens: 0 };
      return { text, promptTokens: 0, completionTokens: 0 };
    }
  }
}

/* ------------------------------ helpers ------------------------------ */

function topoIds(graph: WorkflowGraph): string[] {
  // local import to avoid a cycle at module init in some bundlers
  const indeg = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const n of graph.nodes) {
    indeg.set(n.id, 0);
    adj.set(n.id, []);
  }
  for (const e of graph.edges) {
    if (!indeg.has(e.source) || !indeg.has(e.target)) continue;
    adj.get(e.source)!.push(e.target);
    indeg.set(e.target, (indeg.get(e.target) ?? 0) + 1);
  }
  const order: string[] = [];
  let frontier = graph.nodes.filter((n) => (indeg.get(n.id) ?? 0) === 0).map((n) => n.id);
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
    frontier = graph.nodes.filter((n) => next.includes(n.id)).map((n) => n.id);
  }
  return order.length === graph.nodes.length
    ? order
    : graph.nodes.map((n) => n.id);
}

interface UpstreamBundle {
  /** all upstream text concatenated */
  text: string;
  byHandle: Record<string, string>;
}

function collectUpstream(
  nodeId: string,
  graph: WorkflowGraph,
  outputs: Map<string, string>,
): UpstreamBundle {
  const byHandle: Record<string, string> = {};
  const all: string[] = [];
  for (const e of graph.edges.filter((e) => e.target === nodeId)) {
    const src = outputs.get(e.source);
    if (src == null) continue;
    all.push(src);
    const h = e.targetHandle ?? "in";
    byHandle[h] = byHandle[h] ? `${byHandle[h]}\n\n${src}` : src;
  }
  return { text: all.join("\n\n"), byHandle };
}

function buildPrompt(
  node: GraphNode,
  graph: WorkflowGraph,
  outputs: Map<string, string>,
  inputs: InputValues,
  upstream: UpstreamBundle,
): string {
  const template = String(node.config.prompt ?? "{{prompt}}");
  const base = interpolate(template, node, graph, outputs, inputs, upstream);
  // If the template did not reference upstream data explicitly, append it so
  // context can never silently disappear.
  const usedHandles = /\{\{\s*(prompt|context|upstream|in)\s*\}\}/.test(template);
  if (!usedHandles && upstream.text && !base.includes(upstream.text)) {
    return `${base}\n\n---\nContexto dos nós anteriores:\n${upstream.text}`;
  }
  return base;
}

function interpolate(
  template: string,
  node: GraphNode,
  graph: WorkflowGraph,
  outputs: Map<string, string>,
  inputs: InputValues,
  precomputed?: UpstreamBundle,
): string {
  const up = precomputed ?? collectUpstream(node.id, graph, outputs);
  const lookup = (key: string): string | undefined => {
    const k = key.trim();
    if (!k) return undefined;
    if (k === "upstream" || k === "in") return up.text;
    if (k === "prompt") return up.byHandle.prompt ?? up.text;
    if (k === "context") return up.byHandle.context ?? up.byHandle.query ?? up.text;
    if (k === "extra") return up.byHandle.extra ?? "";
    if (k === "query") return up.byHandle.query ?? up.text;
    const byName = graph.nodes.find(
      (n) => n.id === k || n.label === k || String(n.config.name ?? "") === k,
    );
    if (byName) return outputs.get(byName.id) ?? inputs[String(byName.config.name ?? "")] ?? "";
    return undefined;
  };
  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_m, key: string) => lookup(key) ?? `{{${key}}}`);
}

function applyOp(text: string, op: string): string {
  switch (op) {
    case "upper":
      return text.toUpperCase();
    case "lower":
      return text.toLowerCase();
    case "trim":
      return text.trim().replace(/\n{3,}/g, "\n\n");
    case "sentences":
      return text
        .split(/(?<=[.!?])\s+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => `- ${s}`)
        .join("\n");
    case "json":
      return JSON.stringify({ result: text }, null, 2);
    default:
      return text;
  }
}
