import type { Metadata } from "next";
import { KnowledgeManager } from "@/components/KnowledgeManager";

export const metadata: Metadata = { title: "Knowledge Store · Giselle-ultimate" };
export const dynamic = "force-dynamic";

export default function KnowledgePage() {
  return <KnowledgeManager />;
}
