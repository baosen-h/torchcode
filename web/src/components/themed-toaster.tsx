"use client";

import { Toaster } from "sonner";
import { useAppTheme } from "@/lib/theme";

export function ThemedToaster() {
  const { theme } = useAppTheme();
  return (
    <Toaster
      theme={theme}
      position="bottom-right"
      closeButton
      toastOptions={{ className: "tc-toast" }}
    />
  );
}
