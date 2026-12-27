import type { Metadata } from "next";
import "@/app/profile.css";
import { redirect } from "next/navigation";
import { AccountProfile } from "@/components/account-profile";
import { requireAccount } from "@/lib/auth-server";

export const metadata: Metadata = {
  title: "我的账号",
};

export default async function MyPage() {
  const account = await requireAccount();
  if (!account || account.role === "guest") redirect("/problems");
  return <AccountProfile />;
}
