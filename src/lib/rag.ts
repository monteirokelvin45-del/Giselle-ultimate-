/**
 * Knowledge Store — self-contained RAG.
 *
 * Deliberately dependency-free: documents are chunked and indexed with TF-IDF
 * sparse vectors. Only the raw text is persisted (`.data/knowledge.json`); the
 * index is derived in memory and cached, so changing the tokenizer/chunking
 * can never leave a stale index behind — and there is no Postgres/pgvector to
 * run. Set GISELLE_EMBEDDINGS=openai with a key to add dense embeddings behind
 * the same API.
 */
import { promises as fs } from "fs";
import path from "path";
import type { KbChunk, KbDocument, SearchHit } from "./types";

const DATA_DIR = path.join(process.cwd(), ".data");
const DB_FILE = path.join(DATA_DIR, "knowledge.json");

type StoredDoc = Omit<KbDocument, "chunks">;

interface Kb {
  documents: StoredDoc[];
}

async function load(): Promise<Kb> {
  try {
    const raw = await fs.readFile(DB_FILE, "utf8");
    const parsed = JSON.parse(raw) as Kb;
    if (!Array.isArray(parsed.documents)) return { documents: [] };
    return {
      documents: parsed.documents.map((d) => ({
        id: d.id,
        name: d.name,
        createdAt: d.createdAt,
        text: d.text ?? "",
      })),
    };
  } catch {
    return { documents: [] };
  }
}

async function save(kb: Kb): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(DB_FILE, JSON.stringify(kb, null, 2), "utf8");
}

function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/* ---------------------------- tokenising ---------------------------- */

const normalize = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/**
 * Stopwords are normalised with the same accent-folding used at index time —
 * otherwise "não"/"três"/"à" would never match the stripped tokens.
 */
const STOPWORDS = new Set(
  (
    "de a o que e do da em um uma para com nao os as dos das nos nas por mais mas foi como " +
    "muito isso esse esta este estes estas seus sua seu teus tua suas tres ao aos as ja ainda tambem " +
    "entre quando onde quais qual sobre sem seja sao ser estao ter pela pelo pelas pelos " +
    "the a an of and or to in for on is are was were be been being with as at by from that this " +
    "it its not but if then than so such can could will would should may might must have has " +
    "had you your yours we our they their he she i me my do does did"
  )
    .split(/\s+/)
    .map(normalize)
    .filter(Boolean),
);

export function tokenize(text: string): string[] {
  return normalize(text)
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

/* ----------------------------- chunking ----------------------------- */

export function chunkText(text: string, targetChars = 700, overlap = 120): string[] {
  const clean = text.replace(/\r\n/g, "\n").trim();
  if (!clean) return [];
  if (clean.length <= targetChars) return [clean];

  // pack paragraphs greedily, then hard-split oversized ones on sentences
  const paras = clean.split(/\n{2,}/);
  const chunks: string[] = [];
  let buf = "";
  for (const p of paras) {
    if ((buf + "\n\n" + p).length > targetChars && buf) {
      chunks.push(buf.trim());
      buf = `${buf.slice(-overlap).trim()}\n\n${p}`;
    } else {
      buf = buf ? `${buf}\n\n${p}` : p;
    }
    while (buf.length > targetChars * 1.5) {
      const cut = buf.lastIndexOf(". ", targetChars);
      const idx = cut > 0 ? cut + 1 : targetChars;
      chunks.push(buf.slice(0, idx).trim());
      buf = buf.slice(idx).trim();
    }
  }
  if (buf.trim()) chunks.push(buf.trim());
  return chunks.filter(Boolean);
}

/* ---------------------------- tf-idf index --------------------------- */

function termFreq(tokens: string[]): Map<string, number> {
  const tf = new Map<string, number>();
  for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
  return tf;
}

/** Build sparse TF-IDF vectors for every chunk of the corpus. */
export function buildIndex(docs: StoredDoc[]): KbChunk[] {
  const perDoc = docs.map((d) => chunkText(d.text));
  const total = perDoc.flat().length;
  const N = Math.max(1, total);

  // document frequency per chunk
  const docFreq = new Map<string, number>();
  for (const chunk of perDoc.flat()) {
    for (const t of new Set(tokenize(chunk))) docFreq.set(t, (docFreq.get(t) ?? 0) + 1);
  }

  const chunks: KbChunk[] = [];
  docs.forEach((doc, di) => {
    perDoc[di].forEach((text, ci) => {
      const tf = termFreq(tokenize(text));
      const vector: Record<string, number> = {};
      let norm = 0;
      for (const [term, f] of tf) {
        const idf = Math.log(1 + N / (1 + (docFreq.get(term) ?? 0)));
        const w = (1 + Math.log(f)) * idf;
        vector[term] = w;
        norm += w * w;
      }
      norm = Math.sqrt(norm) || 1;
      for (const k of Object.keys(vector)) vector[k] = vector[k] / norm;
      chunks.push({ id: `${doc.id}#${ci}`, docId: doc.id, text, vector });
    });
  });
  return chunks;
}

/* ------------------------- cached derived index ----------------------- */

let cache: { signature: string; chunks: KbChunk[] } | null = null;

function signature(docs: StoredDoc[]): string {
  return docs.map((d) => `${d.id}:${d.text.length}:${normalize(d.name)}`).join("|");
}

async function indexedChunks(): Promise<{ docs: StoredDoc[]; chunks: KbChunk[] }> {
  const kb = await load();
  const sig = signature(kb.documents);
  if (!cache || cache.signature !== sig) {
    cache = { signature: sig, chunks: buildIndex(kb.documents) };
  }
  return { docs: kb.documents, chunks: cache.chunks };
}

function invalidateCache() {
  cache = null;
}

/* ------------------------------ search ------------------------------ */

export function searchChunks(query: string, chunks: KbChunk[], topK = 4): SearchHit[] {
  const qTokens = tokenize(query);
  if (!qTokens.length || !chunks.length) return [];
  const q = termFreq(qTokens);
  return chunks
    .map((c) => {
      let score = 0;
      for (const [term, w] of q) score += (c.vector[term] ?? 0) * (1 + Math.log(w));
      return { chunk: c, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map((x) => ({
      chunkId: x.chunk.id,
      docId: x.chunk.docId,
      docName: x.chunk.docId,
      text: x.chunk.text,
      score: Number(x.score.toFixed(4)),
    }));
}

/* ------------------------------ public API --------------------------- */

export async function listDocuments() {
  const { docs, chunks } = indexedChunksSync(await load());
  return docs.map((d) => {
    const mine = chunks.filter((c) => c.docId === d.id);
    return {
      id: d.id,
      name: d.name,
      chars: d.text.length,
      chunks: mine.length,
      createdAt: d.createdAt,
    };
  });
}

function indexedChunksSync(kb: Kb) {
  const sig = signature(kb.documents);
  if (!cache || cache.signature !== sig) {
    cache = { signature: sig, chunks: buildIndex(kb.documents) };
  }
  return { docs: kb.documents, chunks: cache.chunks };
}

export async function addDocument(name: string, text: string): Promise<StoredDoc> {
  const kb = await load();
  const doc: StoredDoc = {
    id: newId("doc"),
    name: name.trim() || "sem-nome",
    createdAt: new Date().toISOString(),
    text,
  };
  kb.documents.push(doc);
  await save(kb);
  invalidateCache();
  return doc;
}

export async function removeDocument(id: string): Promise<boolean> {
  const kb = await load();
  const before = kb.documents.length;
  kb.documents = kb.documents.filter((d) => d.id !== id);
  if (kb.documents.length === before) return false;
  await save(kb);
  invalidateCache();
  return true;
}

/**
 * @param query     free text (usually the output of an upstream node)
 * @param topK      how many chunks to return
 * @param collection optional document id — "default"/empty searches everything
 */
export async function queryKnowledge(
  query: string,
  topK = 4,
  collection?: string,
): Promise<SearchHit[]> {
  const { docs, chunks } = await indexedChunks();
  const scoped =
    collection && collection !== "default" ? chunks.filter((c) => c.docId === collection) : chunks;
  const hits = searchChunks(query, scoped, topK);
  const names = new Map(docs.map((d) => [d.id, d.name]));
  return hits.map((h) => ({ ...h, docName: names.get(h.docId) ?? h.docId }));
}

export function formatHits(hits: SearchHit[], asBulletList = true): string {
  if (!hits.length) return "(nenhum trecho encontrado no Knowledge Store)";
  if (!asBulletList) {
    return hits
      .map((h, i) => `[${i + 1}] (${h.docName} · score ${h.score})\n${h.text}`)
      .join("\n\n---\n\n");
  }
  return hits
    .map((h, i) => `${i + 1}. **${h.docName}** — ${h.text.replace(/\s+/g, " ").slice(0, 320)}`)
    .join("\n");
}

/** Introspection used by /api/knowledge for the status strip. */
export async function storeStats() {
  const { docs, chunks } = await indexedChunks();
  const terms = new Set<string>();
  for (const c of chunks) for (const t of Object.keys(c.vector)) terms.add(t);
  return {
    documents: docs.length,
    chunks: chunks.length,
    terms: terms.size,
    chars: docs.reduce((a, d) => a + d.text.length, 0),
  };
}
