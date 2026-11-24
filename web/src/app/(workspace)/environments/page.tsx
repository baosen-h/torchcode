import { LoadingState } from "@/components/loading-state";
import { redirect } from "next/navigation";
import { requireAccount } from "@/lib/auth-server";
import { Suspense } from "react";
import { EnvironmentManager } from "@/components/environment-manager";

export default async function EnvironmentsPage() {
  if ((await requireAccount())?.role === "member") redirect("/problems");
  return <Suspense fallback={<LoadingState />}><EnvironmentManager /></Suspense>;
}
