import { WorksheetHost } from "@/components/worksheet-host";
import type { Library } from "@/lib/api";
import { serverApi } from "@/lib/auth-server";

export const dynamic = "force-dynamic";

export default async function StudyPlanPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, initialLibrary] = await Promise.all([
    params,
    serverApi<Library>("/library?view=compact"),
  ]);
  return (
    <WorksheetHost
      key={id}
      initialRef={{ kind: "plan", id }}
      initialLibrary={initialLibrary}
    />
  );
}
