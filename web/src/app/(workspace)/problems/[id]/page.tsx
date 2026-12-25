import { WorksheetHost } from "@/components/worksheet-host";
import type { TaskDetails } from "@/lib/api";
import { serverApi } from "@/lib/auth-server";

export const dynamic = "force-dynamic";

export default async function ProblemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const initialTask = await serverApi<TaskDetails>(`/tasks/${encodeURIComponent(id)}?record_open=0`);
  return (
    <WorksheetHost
      key={id}
      initialRef={{ kind: "problem", id }}
      initialTask={initialTask}
    />
  );
}
