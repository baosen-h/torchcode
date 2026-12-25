import { WorksheetHost } from "@/components/worksheet-host";
import type { ProjectCategory, SavedProject } from "@/lib/project-helpers";
import { serverApi } from "@/lib/auth-server";

export const dynamic = "force-dynamic";

export default async function ProjectsPage() {
  const initialProjectsData = await serverApi<{ projects: SavedProject[]; categories?: ProjectCategory[] }>("/projects");
  return <WorksheetHost initialProjectsData={initialProjectsData} openIndexFilter="project" />;
}
