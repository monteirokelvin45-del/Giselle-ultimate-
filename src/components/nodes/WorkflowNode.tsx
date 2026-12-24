"use client";

import { Handle, Position, type NodeProps } from "@xyflow/react";
import { memo } from "react";
import { NODE_DEFS } from "@/lib/nodeDefs";
import { findModel } from "@/lib/models";
import type { GNodeData } from "@/lib/types";

const STATUS_RING: Record<string, string> = {
  idle: "border-border",
  queued: "border-slate-500",
  running: "border-accent shadow-[0_0_0_3px_rgba(124,92,255,0.18)]",
  done: "border-ok/60",
  error: "border-danger/70",
};

const STATUS_DOT: Record<string, string> = {
  idle: "bg-slate-600",
  queued: "bg-slate-400",
  running: "bg-accent animate-pulse",
  done: "bg-ok",
  error: "bg-danger",
};

function summary(data: GNodeData): string {
  const c = data.config;
  switch (data.kind) {
    case "input":
      return `{{${String(c.name || data.label)}}}`;
    case "llm": {
      const m = findModel(String(c.model ?? ""));
      return m ? `${m.label} · T=${String(c.temperature ?? 0.7)}` : String(c.model ?? "—");
    }
    case "knowledge":
      return `${String(c.collection ?? "default")} · topK ${String(c.topK ?? 4)}`;
    case "transform":
      return String(c.op && c.op !== "none" ? c.op : "template");
    case "output":
      return String(c.format ?? "markdown");
    default:
      return "";
  }
}

function WorkflowNodeImpl(props: NodeProps) {
  const data = props.data as GNodeData;
  const def = NODE_DEFS[data.kind];
  const status = data.status ?? "idle";
  const preview = (data.output ?? "").trim();
  const isRunning = status === "running";

  return (
    <div
      className={`w-[248px] rounded-xl border bg-panel ${
        STATUS_RING[status]
      } ${props.selected ? "ring-1 ring-accent/70" : ""} transition-[box-shadow,border-color] duration-150`}
    >
      {/* header */}
      <div className="flex items-center gap-2 px-2.5 py-2 border-b border-border/70">
        <span
          className="grid place-items-center h-5 w-5 rounded-md text-[11px] shrink-0"
          style={{ background: `${def.accent}22`, color: def.accent, border: `1px solid ${def.accent}44` }}
        >
          {def.icon}
        </span>
        <span className="text-[12.5px] font-semibold truncate flex-1">{data.label}</span>
        <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${STATUS_DOT[status]}`} title={status} />
      </div>

      {/* config summary */}
      <div className="px-2.5 py-1.5 flex items-center justify-between gap-2">
        <span className="text-[10px] uppercase tracking-wider text-muted">{def.title}</span>
        <span className="chip truncate max-w-[130px]">{summary(data)}</span>
      </div>

      {/* live output */}
      {(preview || isRunning) && (
        <div className="mx-2 mb-2 rounded-lg bg-[#0d1017] border border-border/60 px-2 py-1.5">
          <div
            className={`text-[11px] leading-[1.45] text-slate-400 max-h-[92px] overflow-hidden whitespace-pre-wrap break-words ${
              isRunning ? "thinking" : ""
            }`}
          >
            {preview || "pensando…"}
          </div>
          {data.error ? (
            <div className="mt-1 text-[11px] text-danger break-words">{data.error}</div>
          ) : null}
        </div>
      )}

      {/* ports */}
      {def.inputs.map((p, i) => (
        <Handle
          key={p.handle}
          id={p.handle}
          type="target"
          position={Position.Left}
          style={{ top: 34 + i * 18 }}
          title={p.label}
        />
      ))}
      {def.outputs.map((p) => (
        <Handle key={p.handle} id={p.handle} type="source" position={Position.Right} title={p.label} />
      ))}

    </div>
  );
}

export const WorkflowNode = memo(WorkflowNodeImpl);

export const nodeTypes = {
  input: WorkflowNode,
  llm: WorkflowNode,
  knowledge: WorkflowNode,
  transform: WorkflowNode,
  output: WorkflowNode,
};
