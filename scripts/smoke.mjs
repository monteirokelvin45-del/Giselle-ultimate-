#!/usr/bin/env node
/**
 * End-to-end smoke test. Requires a running server (dev or prod).
 *
 *   npm run dev &   node scripts/smoke.mjs [--base http://localhost:3000]
 *
 * Exercises: page rendering, knowledge ingest/search, graph validation,
 * and runs EVERY template shipped in the Template Hub through the engine.
 */

let base = "http://localhost:3000";
const ai = process.argv.indexOf("--base");
if (ai !== -1 && process.argv[ai + 1]) base = process.argv[ai + 1];

let pass = 0;
let fail = 0;
const ok = (name, extra = "") => {
  pass++;
  console.log(`  \x1b[32m✓\x1b[0m ${name}${extra ? ` \x1b[2m${extra}\x1b[0m` : ""}`);
};
const bad = (name, err) => {
  fail++;
  console.log(`  \x1b[31m✗\x1b[0m ${name}\n      ${err}`);
};

async function page(path) {
  const r = await fetch(base + path);
  const html = await r.text();
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  if (html.includes("<title>Application error")) throw new Error("Next error page");
  return html;
}

/** Drain an NDJSON run stream into its event list. */
async function run(graph, inputs) {
  const res = await fetch(base + "/api/run", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ graph, inputs }),
  });
  if (res.status === 422) {
    const b = await res.json();
    throw new Error(`422 ${JSON.stringify(b.issues ?? b.error)}`);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  return text
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

console.log(`\n\x1b[1mGiselle-ultimate smoke\x1b[0m → ${base}\n`);

console.log("páginas");
for (const p of ["/", "/studio", "/knowledge"]) {
  try {
    await page(p);
    ok(p);
  } catch (e) {
    bad(p, e.message);
  }
}

console.log("\nknowledge store");
try {
  const marker = `smoke-${Date.now()}`;
  const ing = await fetch(base + "/api/knowledge", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: marker,
      text: `Registro de teste ${marker}. Protocolo de incidente exige post-mortem em 48 horas.`,
    }),
  }).then((r) => r.json());
  ok("ingest", `${ing.document?.chunks ?? "?"} chunk(s)`);

  const s = await fetch(base + "/api/knowledge", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: "post-mortem incidente horas", topK: 3 }),
  }).then((r) => r.json());
  const found = (s.hits ?? []).some((h) => h.text.includes(marker));
  found ? ok("search", `${s.hits.length} hit(s)`) : bad("search", "documento de teste não recuperado");

  const scoped = await fetch(base + "/api/knowledge", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: "post-mortem", collection: ing.document.id }),
  }).then((r) => r.json());
  scoped.hits?.length ? ok("collection filter") : bad("collection filter", "0 hits com filtro");

  await fetch(`${base}/api/knowledge?id=${ing.document.id}`, { method: "DELETE" });
  ok("delete");
} catch (e) {
  bad("knowledge", e.message);
}

console.log("\nvalidação de grafo");
try {
  const res = await fetch(base + "/api/run", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      graph: {
        name: "ciclo",
        nodes: [
          { id: "a", kind: "llm", label: "A", config: {} },
          { id: "b", kind: "llm", label: "B", config: {} },
        ],
        edges: [
          { id: "e1", source: "a", target: "b" },
          { id: "e2", source: "b", target: "a" },
        ],
      },
    }),
  });
  res.status === 422 ? ok("rejeita ciclo", "422") : bad("rejeita ciclo", `HTTP ${res.status}`);
} catch (e) {
  bad("validação", e.message);
}

console.log("\ntemplates (execução ponta a ponta)");
try {
  const { templates } = await fetch(base + "/api/templates").then((r) => r.json());
  for (const meta of templates) {
    if (meta.id === "blank") continue;
    const { template } = await fetch(base + `/api/templates?id=${meta.id}`).then((r) => r.json());
    try {
      // supply a value for every input node
      const inputs = {};
      for (const n of template.nodes) {
        if (n.kind === "input") {
          inputs[n.id] = String(n.config.placeholder || `valor de teste para ${n.config.name ?? n.label}`);
        }
      }
      const events = await run(template, inputs);
      const done = events.find((e) => e.type === "run:done");
      const errs = events.filter((e) => e.type === "node:error");
      const tokens = events.filter((e) => e.type === "node:token").length;
      if (!done) throw new Error(errs[0]?.error ?? "run não finalizou");
      const outLen = Object.values(done.outputs).reduce((a, v) => a + v.length, 0);
      ok(meta.name, `${template.nodes.length} nós · ${tokens} deltas · ${outLen} chars · $${done.cost.total.toFixed(5)}`);
    } catch (e) {
      bad(meta.name, e.message);
    }
  }
} catch (e) {
  bad("templates", e.message);
}

console.log(`\n\x1b[1m${fail ? "\x1b[31m" : "\x1b[32m"}${pass} passaram, ${fail} falharam\x1b[0m\n`);
process.exit(fail ? 1 : 0);
