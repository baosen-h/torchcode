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

export type UiFontId = "inter" | "plus-jakarta" | "space-grotesk" | "outfit" | "newsreader";
export type CodeFontId = "jetbrains" | "fira-code" | "ibm-plex";
export type MotionPresetId = "tactile" | "specular" | "levitation" | "ripple";
export type AmbientEffectId = "none" | "starlight" | "embers" | "aurora" | "matrix";

export const UI_FONT_STACKS: Record<UiFontId, string> = {
  inter: 'var(--font-inter), Inter, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif',
  "plus-jakarta": '"Plus Jakarta Sans", var(--font-inter), "PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
  "space-grotesk": '"Space Grotesk", var(--font-inter), "PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
  outfit: '"Outfit", var(--font-inter), "PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
  newsreader: '"Newsreader", Georgia, "Songti SC", "Noto Serif SC", serif',
};

export const CODE_FONT_STACKS: Record<CodeFontId, string> = {
  jetbrains: 'var(--font-mono), "JetBrains Mono", Consolas, ui-monospace, monospace',
  "fira-code": '"Fira Code", var(--font-mono), Consolas, ui-monospace, monospace',
  "ibm-plex": '"IBM Plex Mono", var(--font-mono), Consolas, ui-monospace, monospace',
};

export const VISUAL_STORAGE_KEYS = {
  bg: "torchcode_bg_visual",
  bgOpacity: "torchcode_bg_opacity",
  hero: "torchcode_hero_visual",
  pipeline: "torchcode_pipeline_visual",
  custom: "torchcode_custom_visuals",
  uiFont: "torchcode_ui_font",
  codeFont: "torchcode_code_font",
  motionPreset: "torchcode_motion_preset",
  ambientEffect: "torchcode_ambient_effect",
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
  uiFont: UiFontId;
  codeFont: CodeFontId;
  motionPreset: MotionPresetId;
  ambientEffect: AmbientEffectId;
};

export function readVisualPreferences(): VisualPreferences {
  if (typeof window === "undefined") {
    return {
      bgVisual: "",
      bgOpacity: DEFAULT_BG_OPACITY,
      heroVisual: DEFAULT_HERO_VISUAL,
      pipelineVisual: DEFAULT_PIPELINE_VISUAL,
      uiFont: "inter",
      codeFont: "jetbrains",
      motionPreset: "tactile",
      ambientEffect: "none",
    };
  }
  const rawOpacity = Number(window.localStorage.getItem(VISUAL_STORAGE_KEYS.bgOpacity));
  const bgOpacity = Number.isFinite(rawOpacity) && rawOpacity >= 0.08 && rawOpacity <= 0.72
    ? rawOpacity
    : DEFAULT_BG_OPACITY;
  const rawUiFont = window.localStorage.getItem(VISUAL_STORAGE_KEYS.uiFont) as UiFontId | null;
  const uiFont: UiFontId = rawUiFont && rawUiFont in UI_FONT_STACKS ? rawUiFont : "inter";
  const rawCodeFont = window.localStorage.getItem(VISUAL_STORAGE_KEYS.codeFont) as CodeFontId | null;
  const codeFont: CodeFontId = rawCodeFont && rawCodeFont in CODE_FONT_STACKS ? rawCodeFont : "jetbrains";
  const rawMotion = window.localStorage.getItem(VISUAL_STORAGE_KEYS.motionPreset) as MotionPresetId | null;
  const motionPreset: MotionPresetId =
    rawMotion === "specular" || rawMotion === "levitation" || rawMotion === "ripple" ? rawMotion : "tactile";
  const rawAmbient = window.localStorage.getItem(VISUAL_STORAGE_KEYS.ambientEffect) as AmbientEffectId | null;
  const ambientEffect: AmbientEffectId =
    rawAmbient === "starlight" || rawAmbient === "embers" || rawAmbient === "aurora" || rawAmbient === "matrix"
      ? rawAmbient
      : "none";
  return {
    bgVisual: window.localStorage.getItem(VISUAL_STORAGE_KEYS.bg) || "",
    bgOpacity,
    heroVisual: window.localStorage.getItem(VISUAL_STORAGE_KEYS.hero) || DEFAULT_HERO_VISUAL,
    pipelineVisual: window.localStorage.getItem(VISUAL_STORAGE_KEYS.pipeline) || DEFAULT_PIPELINE_VISUAL,
    uiFont,
    codeFont,
    motionPreset,
    ambientEffect,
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

  if (prefs.uiFont !== "inter") {
    root.style.setProperty("--font-sans-active", UI_FONT_STACKS[prefs.uiFont]);
    root.dataset.uiFont = prefs.uiFont;
  } else {
    root.style.removeProperty("--font-sans-active");
    delete root.dataset.uiFont;
  }

  if (prefs.codeFont !== "jetbrains") {
    root.style.setProperty("--font-mono-active", CODE_FONT_STACKS[prefs.codeFont]);
    root.dataset.codeFont = prefs.codeFont;
  } else {
    root.style.removeProperty("--font-mono-active");
    delete root.dataset.codeFont;
  }

  if (prefs.motionPreset !== "tactile") root.dataset.motionPreset = prefs.motionPreset;
  else delete root.dataset.motionPreset;

  if (prefs.ambientEffect !== "none") root.dataset.ambientEffect = prefs.ambientEffect;
  else delete root.dataset.ambientEffect;

  delete root.dataset.iconWeight;
  delete root.dataset.iconTone;
}

export function updateVisualPreference(partial: Partial<VisualPreferences>): VisualPreferences {
  const current = readVisualPreferences();
  const next: VisualPreferences = {
    bgVisual: partial.bgVisual !== undefined ? partial.bgVisual : current.bgVisual,
    bgOpacity: partial.bgOpacity !== undefined ? partial.bgOpacity : current.bgOpacity,
    heroVisual: partial.heroVisual !== undefined ? partial.heroVisual : current.heroVisual,
    pipelineVisual: partial.pipelineVisual !== undefined ? partial.pipelineVisual : current.pipelineVisual,
    uiFont: partial.uiFont !== undefined ? partial.uiFont : current.uiFont,
    codeFont: partial.codeFont !== undefined ? partial.codeFont : current.codeFont,
    motionPreset: partial.motionPreset !== undefined ? partial.motionPreset : current.motionPreset,
    ambientEffect: partial.ambientEffect !== undefined ? partial.ambientEffect : current.ambientEffect,
  };
  if (typeof window !== "undefined") {
    if (next.bgVisual) window.localStorage.setItem(VISUAL_STORAGE_KEYS.bg, next.bgVisual);
    else window.localStorage.removeItem(VISUAL_STORAGE_KEYS.bg);
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.bgOpacity, String(next.bgOpacity));
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.hero, next.heroVisual);
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.pipeline, next.pipelineVisual);
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.uiFont, next.uiFont);
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.codeFont, next.codeFont);
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.motionPreset, next.motionPreset);
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.ambientEffect, next.ambientEffect);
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
