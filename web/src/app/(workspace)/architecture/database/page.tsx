import type { Metadata } from "next";
import { DatabaseOverview } from "@/components/database-overview";

export const metadata: Metadata = {
  title: "数据库设计",
};

export default function DatabasePage() {
  return <DatabaseOverview />;
}
