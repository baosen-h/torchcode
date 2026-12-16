import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { Toaster } from "sonner";
import "./globals.css";
import "./library.css";
import { TooltipProvider } from "@/components/primitives";
import { LanguageProvider } from "@/lib/i18n";

const inter = Inter({
  subsets: ["latin"],
  display: "swap",
  preload: false,
  variable: "--font-sans",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  display: "swap",
  preload: false,
  variable: "--font-mono",
});

const SPECULATION_RULES = JSON.stringify({
  prefetch: [
    {
      where: {
        and: [
          { href_matches: "/*" },
          { not: { href_matches: "/api/*" } },
          { not: { href_matches: "/login" } },
          { not: { href_matches: "/me" } },
        ],
      },
      eagerness: "moderate",
    },
  ],
});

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
      className={`h-full antialiased ${inter.variable} ${jetbrainsMono.variable}`}
    >
      <head>
        <script type="speculationrules" dangerouslySetInnerHTML={{ __html: SPECULATION_RULES }} />
      </head>
      <body className="app-shell">
        <LanguageProvider>
          <TooltipProvider delayDuration={260} skipDelayDuration={120}>
            {children}
            <Toaster
              theme="dark"
              position="bottom-right"
              closeButton
              toastOptions={{ className: "tc-toast" }}
            />
          </TooltipProvider>
        </LanguageProvider>
      </body>
    </html>
  );
}
