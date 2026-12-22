"use client";

export type VisualAssetItem = {
  id: string;
  filename: string;
  url: string;
  category?: "anime" | "3d" | "custom";
  recommended_slot?: "background" | "hero" | "pipeline";
  style?: string;
  style_en?: string;
  surface: string;
  surface_en?: string;
  generator: string;
  status: string;
  summary: string;
  summary_en?: string;
  exists?: boolean;
  bytes?: number;
};

export type CustomVisualAsset = {
  id: string;
  name: string;
  url: string;
  createdAt: string;
};

export const VISUAL_STORAGE_KEYS = {
  bg: "torchcode_bg_visual",
  bgOpacity: "torchcode_bg_opacity",
  hero: "torchcode_hero_visual",
  pipeline: "torchcode_pipeline_visual",
  custom: "torchcode_custom_visuals",
} as const;

export const VISUAL_EVENT = "torchcode-visual-change";
export const DEFAULT_HERO_VISUAL = "/visuals/hero-tensor-core.jpg";
export const DEFAULT_PIPELINE_VISUAL = "/visuals/wishlist-agent-core.jpg";
export const DEFAULT_BG_OPACITY = 0.36;

export type VisualPreferences = {
  bgVisual: string;
  bgOpacity: number;
  heroVisual: string;
  pipelineVisual: string;
};

export function readVisualPreferences(): VisualPreferences {
  if (typeof window === "undefined") {
    return {
      bgVisual: "",
      bgOpacity: DEFAULT_BG_OPACITY,
      heroVisual: DEFAULT_HERO_VISUAL,
      pipelineVisual: DEFAULT_PIPELINE_VISUAL,
    };
  }
  const rawOpacity = Number(window.localStorage.getItem(VISUAL_STORAGE_KEYS.bgOpacity));
  const bgOpacity = Number.isFinite(rawOpacity) && rawOpacity >= 0.08 && rawOpacity <= 0.72
    ? rawOpacity
    : DEFAULT_BG_OPACITY;
  return {
    bgVisual: window.localStorage.getItem(VISUAL_STORAGE_KEYS.bg) || "",
    bgOpacity,
    heroVisual: window.localStorage.getItem(VISUAL_STORAGE_KEYS.hero) || DEFAULT_HERO_VISUAL,
    pipelineVisual: window.localStorage.getItem(VISUAL_STORAGE_KEYS.pipeline) || DEFAULT_PIPELINE_VISUAL,
  };
}

export function applyVisualPreferencesToDocument(prefs: VisualPreferences) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.style.setProperty("--tc-hero-visual", `url("${prefs.heroVisual}")`);
  root.style.setProperty("--tc-pipeline-visual", `url("${prefs.pipelineVisual}")`);
  if (prefs.bgVisual) {
    root.style.setProperty("--tc-bg-visual", `url("${prefs.bgVisual}")`);
    root.style.setProperty("--tc-bg-opacity", String(prefs.bgOpacity));
    root.dataset.hasWallpaper = "true";
  } else {
    root.style.removeProperty("--tc-bg-visual");
    root.style.removeProperty("--tc-bg-opacity");
    delete root.dataset.hasWallpaper;
  }
}

export function updateVisualPreference(partial: Partial<VisualPreferences>): VisualPreferences {
  const current = readVisualPreferences();
  const next: VisualPreferences = {
    bgVisual: partial.bgVisual !== undefined ? partial.bgVisual : current.bgVisual,
    bgOpacity: partial.bgOpacity !== undefined ? partial.bgOpacity : current.bgOpacity,
    heroVisual: partial.heroVisual !== undefined ? partial.heroVisual : current.heroVisual,
    pipelineVisual: partial.pipelineVisual !== undefined ? partial.pipelineVisual : current.pipelineVisual,
  };
  if (typeof window !== "undefined") {
    if (next.bgVisual) window.localStorage.setItem(VISUAL_STORAGE_KEYS.bg, next.bgVisual);
    else window.localStorage.removeItem(VISUAL_STORAGE_KEYS.bg);
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.bgOpacity, String(next.bgOpacity));
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.hero, next.heroVisual);
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.pipeline, next.pipelineVisual);
    applyVisualPreferencesToDocument(next);
    window.dispatchEvent(new CustomEvent(VISUAL_EVENT, { detail: next }));
  }
  return next;
}

export function readCustomVisuals(): CustomVisualAsset[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(VISUAL_STORAGE_KEYS.custom) || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is CustomVisualAsset =>
        Boolean(item && typeof item.id === "string" && typeof item.url === "string" && typeof item.name === "string"),
    );
  } catch {
    return [];
  }
}

export function saveCustomVisuals(items: CustomVisualAsset[]) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(VISUAL_STORAGE_KEYS.custom, JSON.stringify(items.slice(0, 12)));
}

/** Downscale an uploaded image file cleanly via Canvas so it fits localStorage fast & crisp. */
export async function compressUploadedWallpaper(file: File, maxWidth = 1600): Promise<string> {
  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image decode failed"));
      el.src = bitmapUrl;
    });
    const scale = Math.min(1, maxWidth / Math.max(img.naturalWidth || 1, 1));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL("image/jpeg", 0.84);
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}
