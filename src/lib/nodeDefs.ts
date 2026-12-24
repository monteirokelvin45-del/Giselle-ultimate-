import type { NodeConfig, NodeKind } from "./types";

/**
 * Declarative definition of every node type available on the canvas:
 * which ports it exposes, its default config, and the fields the inspector
 * should render. Adding a node type here is enough to get it in the palette,
 * inspector and engine.
 */

export type FieldType = "text" | "textarea" | "select" | "number" | "toggle" | "multiselect";

export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  placeholder?: string;
  help?: string;
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
  step?: number;
}

export interface PortDef {
  handle: string;
  label: string;
}

export interface NodeDef {
  kind: NodeKind;
  title: string;
  icon: string;
  blurb: string;
  accent: string;
  inputs: PortDef[];
  outputs: PortDef[];
  fields: FieldDef[];
  defaults: NodeConfig;
}

export const NODE_DEFS: Record<NodeKind, NodeDef> = {
  input: {
    kind: "input",
    title: "Entrada",
    icon: "▶",
    blurb: "Valor fornecido pelo usuário ao executar o fluxo.",
    accent: "#22d3ee",
    inputs: [],
    outputs: [{ handle: "out", label: "texto" }],
    fields: [
      { key: "name", label: "Nome da variável", type: "text", placeholder: "topic" },
      { key: "placeholder", label: "Placeholder", type: "textarea", placeholder: "Ex.: lançamento do produto X" },
    ],
    defaults: { name: "entrada", placeholder: "" },
  },
  llm: {
    kind: "llm",
    title: "LLM",
    icon: "✨",
    blurb: "Chama um modelo de linguagem com prompt + contexto.",
    accent: "#7c5cff",
    inputs: [
      { handle: "prompt", label: "prompt" },
      { handle: "context", label: "contexto" },
    ],
    outputs: [{ handle: "out", label: "saída" }],
    fields: [
      { key: "model", label: "Modelo", type: "select", options: [] },
      {
        key: "system",
        label: "Instrução de sistema",
        type: "textarea",
        placeholder: "Você é um assistente que…",
      },
      {
        key: "prompt",
        label: "Prompt",
        type: "textarea",
        placeholder: "Use {{prompt}} e {{context}} para interpolar as entradas.",
        help: "Variáveis: {{prompt}}, {{context}}, {{upstream}}",
      },
      { key: "temperature", label: "Temperatura", type: "number", min: 0, max: 2, step: 0.1 },
      { key: "maxTokens", label: "Máx. tokens de saída", type: "number", min: 1, max: 64000, step: 1 },
    ],
    defaults: {
      model: "openai:gpt-4o-mini",
      system: "Você é um assistente especialista. Responda de forma objetiva e bem estruturada.",
      prompt: "Com base no contexto, responda:\n\n{{prompt}}",
      temperature: 0.7,
      maxTokens: 1024,
    },
  },
  knowledge: {
    kind: "knowledge",
    title: "Knowledge",
    icon: "📚",
    blurb: "Busca trechos relevantes no Knowledge Store (RAG).",
    accent: "#34d399",
    inputs: [{ handle: "query", label: "consulta" }],
    outputs: [{ handle: "out", label: "trechos" }],
    fields: [
      { key: "collection", label: "Coleção", type: "select", options: [] },
      { key: "topK", label: "Top K", type: "number", min: 1, max: 20, step: 1 },
      { key: "query", label: "Consulta fixa (opcional)", type: "textarea", placeholder: "Usa a entrada conectada se vazio." },
      { key: "asBulletList", label: "Formatar como lista", type: "toggle" },
    ],
    defaults: { collection: "default", topK: 4, query: "", asBulletList: true },
  },
  transform: {
    kind: "transform",
    title: "Transform",
    icon: "ƒ",
    blurb: "Template/EDI de texto sem chamar modelo — grátis e determinístico.",
    accent: "#fbbf24",
    inputs: [
      { handle: "in", label: "entrada" },
      { handle: "extra", label: "extra" },
    ],
    outputs: [{ handle: "out", label: "saída" }],
    fields: [
      {
        key: "template",
        label: "Template",
        type: "textarea",
        placeholder: "# {{name}}\n\n{{in}}",
        help: "Variáveis: {{in}}, {{extra}}, {{name}} + nome de qualquer nó anterior",
      },
      { key: "op", label: "Operação extra", type: "select", options: [
        { value: "none", label: "Nenhuma" },
        { value: "upper", label: "MAIÚSCULAS" },
        { value: "lower", label: "minúsculas" },
        { value: "trim", label: "Remover espaços" },
        { value: "sentences", label: "Quebrar em bullets" },
        { value: "json", label: "Envolver em JSON" },
      ] },
    ],
    defaults: { template: "{{in}}", op: "none" },
  },
  output: {
    kind: "output",
    title: "Saída",
    icon: "⬛",
    blurb: "Resultado final exibido no painel de execução.",
    accent: "#94a3b8",
    inputs: [{ handle: "in", label: "entrada" }],
    outputs: [],
    fields: [
      { key: "format", label: "Formato", type: "select", options: [
        { value: "markdown", label: "Markdown" },
        { value: "text", label: "Texto puro" },
        { value: "json", label: "JSON" },
      ] },
    ],
    defaults: { format: "markdown" },
  },
};

export const PALETTE_ORDER: NodeKind[] = ["input", "llm", "knowledge", "transform", "output"];

export function defaultLabel(kind: NodeKind): string {
  return NODE_DEFS[kind].title;
}
