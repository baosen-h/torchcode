import { WorksheetHost } from "@/components/worksheet-host";
import type { DocumentLibrary } from "@/lib/documents";
import { serverApi } from "@/lib/auth-server";

export const dynamic = "force-dynamic";

export default async function DocumentsPage() {
  const initialDocLibrary = await serverApi<DocumentLibrary>("/documents");
  return <WorksheetHost initialDocLibrary={initialDocLibrary} openIndexFilter="document" />;
}
