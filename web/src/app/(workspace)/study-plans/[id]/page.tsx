import { StudyPlans } from "@/components/study-plans";
import type { Library } from "@/lib/api";
import { serverApi } from "@/lib/auth-server";
import "../../../study-plans.css";

export default async function StudyPlanPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, initialLibrary] = await Promise.all([
    params,
    serverApi<Library>("/library?view=compact"),
  ]);
  return <StudyPlans id={id} initialLibrary={initialLibrary} />;
}
