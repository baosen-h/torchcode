import type { Metadata } from "next";
import { HomeCockpit } from "@/components/home-cockpit";
import type { Library } from "@/lib/api";
import { serverApi } from "@/lib/auth-server";

export const metadata: Metadata = {
  title: "总览",
};

export default async function Home() {
  const initialLibrary = await serverApi<Library>("/library?view=compact");
  const todayIso = new Date().toISOString().slice(0, 10);
  return <HomeCockpit initialLibrary={initialLibrary} todayIso={todayIso} />;
}
