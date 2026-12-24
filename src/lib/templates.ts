import type { WorkflowGraph } from "./types";

/**
 * Template Hub — one-click starter workflows.
 * Positions are relative; the studio spreads them on the canvas.
 */

export interface Template {
  id: string;
  name: string;
  description: string;
  icon: string;
  tags: string[];
  build: () => WorkflowGraph;
}

const N = (
  id: string,
  kind: WorkflowGraph["nodes"][number]["kind"],
  label: string,
  config: Record<string, unknown>,
  position: { x: number; y: number },
): WorkflowGraph["nodes"][number] => ({ id, kind, label, config, position });

const E = (source: string, target: string, targetHandle: string, i: number) => ({
  id: `e-${source}-${target}-${i}`,
  source,
  target,
  targetHandle,
});

export const TEMPLATES: Template[] = [
  {
    id: "blank",
    name: "Em branco",
    description: "Canvas limpo para começar do zero.",
    icon: "▢",
    tags: ["início"],
    build: () => ({ name: "Novo fluxo", nodes: [], edges: [] }),
  },
  {
    id: "research",
    name: "Research Assistant",
    description: "Consulta o Knowledge Store e sintetiza um relatório com fontes.",
    icon: "🔍",
    tags: ["RAG", "pesquisa"],
    build: () => ({
      name: "Research Assistant",
      nodes: [
        N("in", "input", "Tema", { name: "tema", placeholder: "impacto de IA em e-commerce" }, { x: 0, y: 120 }),
        N("kb", "knowledge", "Base de conhecimento", { collection: "default", topK: 5, asBulletList: true }, { x: 280, y: 0 }),
        N("llm", "llm", "Síntese", {
          model: "anthropic:claude-sonnet-4-5",
          system: "Você é um analista de pesquisa. Cite apenas fatos presentes no contexto.",
          prompt: "Tema: {{prompt}}\n\nFontes recuperadas:\n{{context}}\n\nEscreva um relatório curto com: Resumo, Achados (bullets) e Riscos.",
          temperature: 0.4,
        }, { x: 600, y: 120 }),
        N("out", "output", "Relatório", { format: "markdown" }, { x: 920, y: 140 }),
      ],
      edges: [
        E("in", "kb", "query", 1),
        E("in", "llm", "prompt", 2),
        E("kb", "llm", "context", 3),
        E("llm", "out", "in", 4),
      ],
    }),
  },
  {
    id: "code-review",
    name: "Code Reviewer",
    description: "Dois modelos revisam em paralelo; um terceiro consolida o veredicto.",
    icon: "🧐",
    tags: ["código", "multi-modelo"],
    build: () => ({
      name: "Code Reviewer",
      nodes: [
        N("in", "input", "Diff", { name: "diff", placeholder: "cole o diff aqui" }, { x: 0, y: 140 }),
        N("a", "llm", "Segurança (GPT-4o)", {
          model: "openai:gpt-4o",
          system: "Você é um engenheiro de segurança. Aponte vulnerabilidades e impacto.",
          prompt: "Revise apenas aspectos de SEGURANÇA:\n\n{{prompt}}",
          temperature: 0.2,
        }, { x: 300, y: 0 }),
        N("b", "llm", "Legibilidade (Gemini)", {
          model: "google:gemini-2.5-flash",
          system: "Você revisa clareza, nomes e complexidade ciclomática.",
          prompt: "Revise apenas CLAREZA e MANUTENIBILIDADE:\n\n{{prompt}}",
          temperature: 0.2,
        }, { x: 300, y: 280 }),
        N("merge", "transform", "Concatenar", { template: "## Segurança\n{{extra}}\n\n## Legibilidade\n{{in}}", op: "none" }, { x: 640, y: 140 }),
        N("verdict", "llm", "Veredicto (Claude)", {
          model: "anthropic:claude-sonnet-4-5",
          system: "Consolide as duas revisões num veredicto: APROVAR, APROVAR COM RESSALVAS ou REJEITAR.",
          prompt: "{{upstream}}",
          temperature: 0.3,
        }, { x: 940, y: 140 }),
        N("out", "output", "Resultado", { format: "markdown" }, { x: 1240, y: 160 }),
      ],
      edges: [
        E("in", "a", "prompt", 1),
        E("in", "b", "prompt", 2),
        { id: "e-a-merge", source: "a", target: "merge", targetHandle: "extra" },
        { id: "e-b-merge", source: "b", target: "merge", targetHandle: "in" },
        E("merge", "verdict", "prompt", 5),
        E("verdict", "out", "in", 6),
      ],
    }),
  },
  {
    id: "prd",
    name: "Gerador de PRD",
    description: "Transforma uma ideia de uma frase num PRD estruturado.",
    icon: "📄",
    tags: ["produto", "docs"],
    build: () => ({
      name: "Gerador de PRD",
      nodes: [
        N("in", "input", "Ideia", { name: "ideia", placeholder: "app que resume reuniões em ações" }, { x: 0, y: 120 }),
        N("outline", "llm", "Estrutura", {
          model: "openai:gpt-4.1-mini",
          system: "Você é um PM sênior.",
          prompt: "Crie o sumário de um PRD para: {{prompt}}. Seções: Problema, Personas, Solução, Métricas de sucesso, Riscos, Milestones.",
          temperature: 0.5,
        }, { x: 300, y: 120 }),
        N("draft", "llm", "Redação", {
          model: "anthropic:claude-opus-4-5",
          system: "Escreva em Markdown, tom objetivo, sem jargão vazio.",
          prompt: "Siga exatamente este sumário e desenvolva cada seção:\n\n{{context}}\n\nIdeia original: {{prompt}}",
          temperature: 0.6,
        }, { x: 620, y: 120 }),
        N("out", "output", "PRD", { format: "markdown" }, { x: 940, y: 140 }),
      ],
      edges: [
        E("in", "outline", "prompt", 1),
        { id: "e-outline-draft-p", source: "in", target: "draft", targetHandle: "prompt" },
        { id: "e-outline-draft-c", source: "outline", target: "draft", targetHandle: "context" },
        E("draft", "out", "in", 4),
      ],
    }),
  },
  {
    id: "classifier",
    name: "Classificador barato",
    description: "Triagem de tickets com um modelo económico e saída JSON.",
    icon: "🏷",
    tags: ["automação", "custo baixo"],
    build: () => ({
      name: "Classificador de Tickets",
      nodes: [
        N("in", "input", "Ticket", { name: "ticket", placeholder: "não consigo fazer login desde ontem" }, { x: 0, y: 100 }),
        N("cls", "llm", "Classificar", {
          model: "anthropic:claude-haiku-4-5",
          system: 'Responda SOMENTE com JSON: {"categoria": string, "urgencia": "baixa|média|alta", "resumo": string}.',
          prompt: "Classifique o ticket abaixo.\n\n{{prompt}}",
          temperature: 0,
          maxTokens: 256,
        }, { x: 320, y: 100 }),
        N("fmt", "transform", "Formatar", { template: "{{in}}", op: "json" }, { x: 660, y: 100 }),
        N("out", "output", "JSON", { format: "text" }, { x: 960, y: 120 }),
      ],
      edges: [E("in", "cls", "prompt", 1), E("cls", "fmt", "in", 2), E("fmt", "out", "in", 3)],
    }),
  },
];
