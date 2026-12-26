import type { Metadata } from "next";
import { StandardsOverview } from "@/components/standards-overview";

export const metadata: Metadata = {
  title: "标准与透明流程",
};

export default function StandardsPage() {
  return <StandardsOverview />;
}
