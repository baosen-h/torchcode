import type { Metadata } from "next";
import registry from "@/lib/standards-registry.json";
import reports from "@/lib/quality-reports.json";
import { StandardsOverview, type StandardsReportSummary } from "@/components/standards-overview";

export const metadata: Metadata = {
  title: "标准与透明流程",
};

const recentReports: StandardsReportSummary[] = reports.slice(0, 2).map((entry) => ({
  release: entry.release,
  rubric: entry.rubric,
  profile: entry.profile,
  chromium: entry.chromium,
  runs: entry.runs,
  comparison_id: entry.comparison_id,
  dataset_sha256: entry.dataset_sha256,
  workflow_dataset: entry.workflow_dataset,
  environment: entry.environment,
  results: Object.fromEntries(
    Object.entries(entry.results).map(([k, v]) => [
      k,
      v
        ? {
            value: v.value,
            count: "count" in v ? v.count : undefined,
            successes: "successes" in v ? v.successes : undefined,
            failed: "failed" in v ? v.failed : undefined,
            detail: "detail" in v ? v.detail : undefined,
          }
        : undefined,
    ]),
  ),
}));

export default function StandardsPage() {
  return <StandardsOverview registry={registry} reports={recentReports} />;
}
