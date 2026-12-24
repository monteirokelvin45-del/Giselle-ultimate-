import type { Metadata } from "next";
import { Studio } from "@/components/Studio";
import { availableProviders } from "@/lib/providers";
import type { ProviderId } from "@/lib/models";

export const metadata: Metadata = {
  title: "Studio · Giselle-ultimate",
};

export const dynamic = "force-dynamic";

export default function StudioPage() {
  const ready = new Set(availableProviders());
  const providers: Record<ProviderId, boolean> = {
    openai: ready.has("openai"),
    anthropic: ready.has("anthropic"),
    google: ready.has("google"),
  };
  return <Studio providers={providers} />;
}
