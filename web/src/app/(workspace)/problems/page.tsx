import type { Metadata } from "next";
import "@/app/library.css";
import { ProblemLibrary } from "@/components/problem-library";
import type { Library } from "@/lib/api";
import { serverApi } from "@/lib/auth-server";

export const metadata: Metadata = {
  title: "题库",
};

export default async function ProblemsPage() {
  const initialLibrary = await serverApi<Library>("/library?view=compact");
  return <ProblemLibrary initialLibrary={initialLibrary} />;
}
