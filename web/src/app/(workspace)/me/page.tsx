import { redirect } from "next/navigation";
import { AccountProfile } from "@/components/account-profile";
import { requireAccount } from "@/lib/auth-server";

export default async function MyPage() {
  const account = await requireAccount();
  if (!account || account.role === "guest") redirect("/problems");
  return <AccountProfile />;
}
