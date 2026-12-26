import type { Metadata } from "next";
import "@/app/documents.css";
import "@/app/projects.css";
import { DocumentLibrary } from "@/components/document-library";
import { serverApi } from "@/lib/auth-server";
import type { DocumentLibrary as DocLibraryData } from "@/lib/documents";

export const metadata: Metadata = {
  title: "文档书架",
};

export const dynamic = "force-dynamic";

export default async function DocumentsPage() {
  const initialLibrary = await serverApi<DocLibraryData>("/documents");
  return <DocumentLibrary initialLibrary={initialLibrary} />;
}
