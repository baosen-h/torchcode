import { LibraryProvider } from "@/components/library-provider";
import { SiteHeader } from "@/components/ui";
import { VisualThemeProvider } from "@/components/visual-theme-provider";
import { requireAccount } from "@/lib/auth-server";

export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const account = await requireAccount();
  return <LibraryProvider account={account}>
    <VisualThemeProvider />
    {account && <meta name="torchcode-account" content={account.id} data-role={account.role} />}
    <SiteHeader />
    {children}
  </LibraryProvider>;
}
