import type { Metadata, Viewport } from "next";
import "@xyflow/react/dist/style.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Giselle-ultimate — AI Workflow Studio",
  description:
    "Editor visual de workflows de IA: multi-modelo, knowledge store local, engine com streaming e estimador de custo. Self-hosted, sem serviços externos.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0b0d12",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
