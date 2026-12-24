import { runWorkflow } from "@/lib/engine";
import { validateGraph } from "@/lib/graph";
import type { InputValues, WorkflowGraph } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/run  →  NDJSON stream of RunEvents.
 * body: { graph: WorkflowGraph, inputs?: Record<string,string> }
 */
export async function POST(req: Request) {
  let body: { graph?: WorkflowGraph; inputs?: InputValues };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "JSON inválido." }, { status: 400 });
  }

  const graph = body.graph;
  if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) {
    return Response.json({ error: "Campo `graph` com nodes[] e edges[] é obrigatório." }, { status: 400 });
  }

  const check = validateGraph(graph);
  if (!check.ok) {
    return Response.json({ error: "Workflow inválido.", issues: check.errors }, { status: 422 });
  }

  const encoder = new TextEncoder();
  const abort = new AbortController();
  req.signal.addEventListener("abort", () => abort.abort());

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (obj: unknown) => controller.enqueue(encoder.encode(`${JSON.stringify(obj)}\n`));
      try {
        for await (const ev of runWorkflow({ graph, inputs: body.inputs ?? {}, signal: abort.signal })) {
          send(ev);
        }
      } catch (e) {
        send({ type: "run:error", error: e instanceof Error ? e.message : String(e) });
      } finally {
        controller.close();
      }
    },
    cancel() {
      abort.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
    },
  });
}
