import type { Metadata } from "next";
import "./globals.css";
import "./library.css";
import { LanguageProvider } from "@/lib/i18n";

export const metadata: Metadata = {
  title: "TorchCode",
  description: "A personal workspace for machine learning code practice",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="zh-CN"
      className="h-full antialiased"
    >
      <body className="app-shell"><LanguageProvider>{children}</LanguageProvider></body>
    </html>
  );
}
