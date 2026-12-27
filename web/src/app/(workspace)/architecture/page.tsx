import type { Metadata } from "next";
import architecture from "@/lib/architecture-map.json";
import { ArchitectureOverview } from "@/components/architecture-overview";

export const metadata: Metadata = {
  title: "网站架构",
};

export default function ArchitecturePage() {
  return <ArchitectureOverview architecture={architecture} />;
}
