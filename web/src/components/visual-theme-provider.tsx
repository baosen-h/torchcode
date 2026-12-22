"use client";

import { useEffect, useState } from "react";
import {
  applyVisualPreferencesToDocument,
  readVisualPreferences,
  VISUAL_EVENT,
  type VisualPreferences,
} from "@/lib/visual-assets";

export function VisualThemeProvider() {
  const [prefs, setPrefs] = useState<VisualPreferences | null>(null);

  useEffect(() => {
    const sync = () => {
      const next = readVisualPreferences();
      applyVisualPreferencesToDocument(next);
      setPrefs(next);
    };
    sync();
    window.addEventListener(VISUAL_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(VISUAL_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  if (!prefs?.bgVisual) return null;

  return (
    <div
      className="tc-ambient-wallpaper"
      aria-hidden="true"
      style={{
        backgroundImage: `url("${prefs.bgVisual}")`,
        opacity: prefs.bgOpacity,
      }}
    />
  );
}
