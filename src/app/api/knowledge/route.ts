import { addDocument, listDocuments, queryKnowledge, removeDocument, storeStats } from "@/lib/rag";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/knowledge → indexed documents + store stats */
export async function GET() {
  const [documents, stats] = await Promise.all([listDocuments(), storeStats()]);
  return Response.json({ documents, stats });
}

/**
 * POST /api/knowledge
 *  body { name, text }            → ingest a document
 *  body { query, topK?, collection? } → semantic search
 */
export async function POST(req: Request) {
  let body: { name?: string; text?: string; query?: string; topK?: number; collection?: string };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "JSON inválido." }, { status: 400 });
  }

  if (typeof body.query === "string") {
    const hits = await queryKnowledge(
      body.query,
      Math.min(20, Math.max(1, body.topK ?? 4)),
      body.collection,
    );
    return Response.json({ query: body.query, hits });
  }

  const text = (body.text ?? "").trim();
  if (!text) return Response.json({ error: "Campo `text` é obrigatório." }, { status: 400 });
  if (text.length > 400_000) {
    return Response.json({ error: "Documento muito longo (limite: 400k caracteres)." }, { status: 413 });
  }

  const doc = await addDocument(body.name ?? "sem-nome", text);
  const listed = (await listDocuments()).find((d) => d.id === doc.id);
  return Response.json({ document: listed ?? { ...doc, chunks: 0, chars: doc.text.length } }, { status: 201 });
}

/** DELETE /api/knowledge?id=doc-xxx */
export async function DELETE(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return Response.json({ error: "Parâmetro `id` obrigatório." }, { status: 400 });
  const removed = await removeDocument(id);
  return Response.json({ removed }, { status: removed ? 200 : 404 });
}
