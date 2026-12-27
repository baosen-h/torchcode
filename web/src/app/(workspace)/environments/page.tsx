import type { Metadata } from "next";
import "@/app/environments.css";
import { LoadingState } from "@/components/loading-state";
import { redirect } from "next/navigation";
import { requireAccount } from "@/lib/auth-server";
import { Suspense } from "react";
import { EnvironmentManager } from "@/components/environment-manager";

export const metadata: Metadata = {
  title: "运行环境",
};

export default async function EnvironmentsPage() {
  if ((await requireAccount())?.role === "member") redirect("/problems");
  return <Suspense fallback={<LoadingState />}><EnvironmentManager /></Suspense>;
}
