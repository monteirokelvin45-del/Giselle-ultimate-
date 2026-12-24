"use client";

import {
  Background,
  BackgroundVariant,
  MiniMap,
  ReactFlow,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
} from "@xyflow/react";
import { useCallback } from "react";
import { useStudio, type FlowEdge, type FlowNode } from "@/lib/store";
import { nodeTypes } from "./nodes/WorkflowNode";
import { NODE_DEFS } from "@/lib/nodeDefs";
import type { NodeKind } from "@/lib/types";

export function FlowCanvas() {
  const nodes = useStudio((s) => s.nodes) as unknown as Node[];
  const edges = useStudio((s) => s.edges) as unknown as Edge[];
  const onNodesChange = useStudio((s) => s.onNodesChange);
  const onEdgesChange = useStudio((s) => s.onEdgesChange);
  const connect = useStudio((s) => s.connect);
  const select = useStudio((s) => s.select);
  const addNode = useStudio((s) => s.addNode);
  const { screenToFlowPosition } = useReactFlow();

  const onConnect = useCallback(
    (c: Connection) =>
      connect({
        source: c.source!,
        target: c.target!,
        sourceHandle: c.sourceHandle,
        targetHandle: c.targetHandle,
      }),
    [connect],
  );

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      const kind = event.dataTransfer.getData("application/giselle-node") as NodeKind;
      if (!kind || !NODE_DEFS[kind]) return;
      const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      addNode(kind, position);
    },
    [addNode, screenToFlowPosition],
  );

  const onDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  }, []);

  return (
    <div className="relative h-full w-full" onDrop={onDrop} onDragOver={onDragOver}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange as never}
        onEdgesChange={onEdgesChange as never}
        onConnect={onConnect}
        onNodeClick={(_, n) => select(n.id)}
        onPaneClick={() => select(null)}
        onDelete={({ nodes: dn, edges: de }) => {
          const st = useStudio.getState();
          dn.forEach((n) => st.removeNode(n.id));
          if (de.length) st.onEdgesChange(de.map((e) => ({ id: e.id, type: "remove" as const })));
        }}
        fitView
        fitViewOptions={{ padding: 0.25, maxZoom: 1 }}
        minZoom={0.2}
        maxZoom={2}
        proOptions={{ hideAttribution: false }}
        defaultEdgeOptions={{ style: { strokeWidth: 2, stroke: "#2b3444" } }}
      >
        <Background variant={BackgroundVariant.Dots} gap={18} size={1.4} color="#1e2531" />
        <MiniMap
          pannable
          zoomable
          nodeColor={(n) => NODE_DEFS[(n.data as { kind: NodeKind }).kind]?.accent ?? "#7c5cff"}
          maskColor="rgba(11,13,18,0.72)"
          style={{ height: 92, width: 148 }}
        />
      </ReactFlow>

      {nodes.length === 0 && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <div className="text-center max-w-xs">
            <div className="text-3xl mb-2">⌘</div>
            <p className="text-sm text-muted">
              Arraste um bloco da esquerda para o canvas, ou abra um template no topo.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

export type { FlowNode, FlowEdge };
