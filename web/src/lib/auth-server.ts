import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { headers } from "next/headers";

export type Account = { id: string; email: string; role: "owner" | "member" | "guest"; avatar_revision: string | null };

export const currentAccount = cache(async (): Promise<Account | null> => {
  await connection();
  if (process.env.TORCHCODE_GUEST_ORIGIN) {
    const host = (await headers()).get("host");
    const guestHost = new URL(process.env.TORCHCODE_GUEST_ORIGIN).host;
    if (host === guestHost) return { id: "public-guest", email: "测试用户", role: "guest", avatar_revision: null };
  }
  if (!process.env.TORCHCODE_AUTH_ORIGIN) return null;
  const session = (await cookies()).get("torchcode_session");
  if (!session) return null;
  const backend = process.env.TORCHCODE_API_URL || "http://127.0.0.1:8000";
  const response = await fetch(`${backend}/api/auth/session`, {
    cache: "no-store",
    headers: { Cookie: `torchcode_session=${encodeURIComponent(session.value)}` },
  });
  if (!response.ok) throw new Error("Could not verify the TorchCode session");
  return response.json();
});

export async function requireAccount() {
  const account = await currentAccount();
  if (process.env.TORCHCODE_AUTH_ORIGIN && !account) redirect("/login");
  return account;
}

export async function serverApi<T>(path: string): Promise<T | null> {
  try {
    await connection();
    const backend = process.env.TORCHCODE_API_URL || "http://127.0.0.1:8000";
    const incomingHeaders = await headers();
    const cookieHeader = incomingHeaders.get("cookie");
    const hostHeader = incomingHeaders.get("host");
    const requestHeaders: Record<string, string> = {};
    if (cookieHeader) requestHeaders.Cookie = cookieHeader;
    if (hostHeader) requestHeaders["X-Forwarded-Host"] = hostHeader;
    const response = await fetch(`${backend}/api${path}`, {
      cache: "no-store",
      headers: requestHeaders,
    });
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  }
}
