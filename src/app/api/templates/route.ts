import { TEMPLATES } from "@/lib/templates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/templates → catalogue metadata
 * GET /api/templates?id=code-review → the full workflow graph
 */
export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  if (id) {
    const t = TEMPLATES.find((x) => x.id === id);
    if (!t) return Response.json({ error: `Template não encontrado: ${id}` }, { status: 404 });
    return Response.json({ template: t.build() });
  }
  return Response.json({
    templates: TEMPLATES.map(({ build, ...meta }) => {
      void build;
      return meta;
    }),
  });
}
