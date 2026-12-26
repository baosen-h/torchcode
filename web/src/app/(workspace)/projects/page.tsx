import type { Metadata } from "next";
import "@/app/study-plans.css";
import "@/app/projects.css";
import { ProjectsLibrary, type ProjectCategory, type SavedProject } from "@/components/projects-library";
import { serverApi } from "@/lib/auth-server";

export const metadata: Metadata = {
  title: "项目库",
};

export const dynamic = "force-dynamic";

export default async function ProjectsPage() {
  const initialData = await serverApi<{ projects: SavedProject[]; categories?: ProjectCategory[] }>("/projects");
  return <ProjectsLibrary initialData={initialData} />;
}
