import { WorksheetHost } from "@/components/worksheet-host";
import type { Library, TaskDetails } from "@/lib/api";
import type { DocumentLibrary } from "@/lib/documents";
import type { ProjectCategory, SavedProject } from "@/lib/project-helpers";
import { serverApi } from "@/lib/auth-server";

export const dynamic = "force-dynamic";

export default async function Home() {
  const [initialLibrary, initialProjectsData, initialDocLibrary] = await Promise.all([
    serverApi<Library>("/library?view=compact"),
    serverApi<{ projects: SavedProject[]; categories?: ProjectCategory[] }>("/projects"),
    serverApi<DocumentLibrary>("/documents"),
  ]);

  let initialTask: TaskDetails | null = null;
  if (
    !(initialProjectsData?.projects?.length) &&
    !(initialDocLibrary?.documents?.length) &&
    initialLibrary?.tasks?.length
  ) {
    const pick =
      initialLibrary.tasks.find((tk) => tk.progress.status === "attempted") ??
      initialLibrary.tasks[0];
    if (pick) {
      initialTask = await serverApi<TaskDetails>(
        `/tasks/${encodeURIComponent(pick.id)}?record_open=0`,
      );
    }
  }

  return (
    <WorksheetHost
      initialLibrary={initialLibrary}
      initialTask={initialTask}
      initialProjectsData={initialProjectsData}
      initialDocLibrary={initialDocLibrary}
    />
  );
}
