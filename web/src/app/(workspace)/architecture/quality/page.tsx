import type { Metadata } from "next";
import { Suspense } from "react";
import architecture from "@/lib/architecture-map.json";
import reports from "@/lib/quality-reports.json";
import rubric from "@/lib/quality-rubric.json";
import registry from "@/lib/standards-registry.json";
import { QualityDashboard, type QualityReleaseSummary } from "@/components/quality-dashboard";
import "../../../quality.css";

export const metadata: Metadata = {
  title: "质量实测",
};

const releases: QualityReleaseSummary[] = architecture.changes.map((entry) => ({
  id: entry.id,
  date: entry.date,
  title: entry.title,
}));
const archivedIds = registry.items.filter((item) => item.status === "archived").map((item) => item.id);
const archivedSet = new Set(archivedIds);
const metrics = rubric.metrics
  .filter(([id]) => !archivedSet.has(String(id)))
  .map(([id, zh, en, unit]) => ({ id: String(id), zh: String(zh), en: String(en), unit: String(unit) }));

export default function QualityPage() {
  return (
    <Suspense>
      <QualityDashboard
        releases={releases}
        reports={reports}
        metrics={metrics}
        archivedCount={archivedIds.length}
      />
    </Suspense>
  );
}
