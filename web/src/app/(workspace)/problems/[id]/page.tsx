import type { Metadata } from "next";
import "@/app/workspace-studio.css";
import { TaskWorkspace } from "@/components/task-workspace";
import type { TaskDetails } from "@/lib/api";
import { serverApi } from "@/lib/auth-server";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const task = await serverApi<TaskDetails>(`/tasks/${encodeURIComponent(id)}?record_open=0`);
  return {
    title: task?.title || "练习题",
  };
}

export default async function ProblemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const initialTask = await serverApi<TaskDetails>(`/tasks/${encodeURIComponent(id)}?record_open=0`);
  return <TaskWorkspace key={id} taskId={id} initialTask={initialTask} />;
}
