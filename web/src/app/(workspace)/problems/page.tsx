import { WorksheetHost } from "@/components/worksheet-host";
import type { Library } from "@/lib/api";
import { serverApi } from "@/lib/auth-server";

export const dynamic = "force-dynamic";

export default async function ProblemsPage() {
  const initialLibrary = await serverApi<Library>("/library?view=compact");
  return <WorksheetHost initialLibrary={initialLibrary} openIndexFilter="problem" />;
}
