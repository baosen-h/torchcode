"use client";

export type VisualAssetItem = {
  id: string;
  filename: string;
  url: string;
  category?: "ai-persona" | "anime" | "3d" | "custom";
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

export type UiFontId =
  | "inter"
  | "plus-jakarta"
  | "space-grotesk"
  | "newsreader"
  | "fredoka"
  | "comic-neue"
  | "caveat"
  | "silkscreen"
  | "outfit";

export type CodeFontId =
  | "jetbrains"
  | "fira-code"
  | "ibm-plex"
  | "victor-mono"
  | "vt323"
  | "space-mono";

export type MotionPresetId =
  | "tactile"
  | "specular"
  | "levitation"
  | "ripple"
  | "jelly"
  | "neon";

export type TransitionPresetId =
  | "fade-slide"
  | "zoom-spring"
  | "blur-focus"
  | "cyber-wipe";

export type CursorEffectId =
  | "none"
  | "sparkle"
  | "sakura"
  | "spotlight"
  | "reticle";

export type StyleEffectId =
  | "none"
  | "gradient-title"
  | "neon-border"
  | "pixel-frame"
  | "soft-glow";

export type ScrollEffectId =
  | "none"
  | "progress-bar"
  | "card-reveal";

export type CelebrationEffectId =
  | "confetti"
  | "sakura-burst"
  | "ember-sparks"
  | "pixel-xp";

export type AmbientEffectId =
  | "none"
  | "sakura"
  | "snow"
  | "rain"
  | "starlight"
  | "embers"
  | "aurora"
  | "matrix";

export type AccentPaletteId =
  | "ember"
  | "gemini"
  | "claude"
  | "emerald"
  | "linear"
  | "sakura";

export type CardStyleId =
  | "crisp"
  | "liquid-glass"
  | "elevated"
  | "editorial"
  | "prism"
  | "plush";

export type InputStyleId =
  | "recessed"
  | "floating-glass"
  | "underline"
  | "luminous";

export type ButtonStyleId =
  | "sharp"
  | "pill"
  | "specular"
  | "ghost-glow";

export type SurfaceTextureId =
  | "clean"
  | "film-grain"
  | "spotlight"
  | "dot-grid";

export type SuggestToolbarStyleId =
  | "ember-pill"
  | "liquid-glass"
  | "linear-command"
  | "editorial-paper"
  | "goodnotes-dock"
  | "cyber-hud";

export type BrandEditionId =
  | "default"
  | "github"
  | "gemini"
  | "claude"
  | "chatgpt";

export const UI_FONT_STACKS: Record<UiFontId, string> = {
  inter: 'var(--font-inter), Inter, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif',
  "plus-jakarta": '"Plus Jakarta Sans", var(--font-inter), "PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
  "space-grotesk": '"Space Grotesk", var(--font-inter), "PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
  newsreader: '"Newsreader", "Noto Serif SC", "Source Han Serif SC", "Songti SC", Georgia, serif',
  fredoka: '"Fredoka", "ZCOOL KuaiLe", "M PLUS Rounded 1c", "YouYuan", "PingFang SC", "Microsoft YaHei", sans-serif',
  "comic-neue": '"Comic Neue", "M PLUS Rounded 1c", "YouYuan", "PingFang SC", "Microsoft YaHei", "Noto Sans SC", cursive, sans-serif',
  caveat: '"Caveat", "Ma Shan Zheng", "KaiTi", "STKaiti", cursive, serif',
  silkscreen: '"Silkscreen", "DotGothic16", "SimSun", ui-monospace, monospace',
  outfit: '"Outfit", "Long Cang", "KaiTi", "PingFang SC", sans-serif',
};

export const CODE_FONT_STACKS: Record<CodeFontId, string> = {
  jetbrains: 'var(--font-mono), "JetBrains Mono", Consolas, ui-monospace, monospace',
  "fira-code": '"Fira Code", var(--font-mono), Consolas, ui-monospace, monospace',
  "ibm-plex": '"IBM Plex Mono", var(--font-mono), Consolas, ui-monospace, monospace',
  "victor-mono": '"Victor Mono", var(--font-mono), Consolas, ui-monospace, monospace',
  vt323: '"VT323", "DotGothic16", var(--font-mono), ui-monospace, monospace',
  "space-mono": '"Space Mono", var(--font-mono), Consolas, ui-monospace, monospace',
};

const EXPRESSIVE_CJK_FONTS_URL =
  "https://fonts.googleapis.com/css2?family=DotGothic16&family=Long+Cang&family=M+PLUS+Rounded+1c:wght@400;500;700&family=Ma+Shan+Zheng&family=Noto+Serif+SC:wght@400;600&family=ZCOOL+KuaiLe&display=swap";

const CJK_FONT_IDS = new Set<UiFontId | CodeFontId>([
  "newsreader",
  "fredoka",
  "comic-neue",
  "caveat",
  "silkscreen",
  "outfit",
  "vt323",
]);

export function ensureExpressiveCjkFontsLoaded() {
  if (typeof document === "undefined") return;
  if (document.getElementById("tc-expressive-cjk-fonts")) return;
  const link = document.createElement("link");
  link.id = "tc-expressive-cjk-fonts";
  link.rel = "stylesheet";
  link.href = EXPRESSIVE_CJK_FONTS_URL;
  document.head.appendChild(link);
}

export const VISUAL_STORAGE_KEYS = {
  bg: "torchcode_bg_visual",
  bgOpacity: "torchcode_bg_opacity",
  hero: "torchcode_hero_visual",
  pipeline: "torchcode_pipeline_visual",
  custom: "torchcode_custom_visuals",
  uiFont: "torchcode_ui_font",
  codeFont: "torchcode_code_font",
  motionPreset: "torchcode_motion_preset",
  transitionPreset: "torchcode_transition_preset",
  cursorEffect: "torchcode_cursor_effect",
  styleEffect: "torchcode_style_effect",
  scrollEffect: "torchcode_scroll_effect",
  celebrationEffect: "torchcode_celebration_effect",
  ambientEffect: "torchcode_ambient_effect",
  accentPalette: "torchcode_accent_palette",
  cardStyle: "torchcode_card_style",
  inputStyle: "torchcode_input_style",
  buttonStyle: "torchcode_button_style",
  surfaceTexture: "torchcode_surface_texture",
  suggestToolbar: "torchcode_suggest_toolbar",
  brandEdition: "torchcode_brand_edition",
} as const;

export const VISUAL_EVENT = "torchcode-visual-change";
export const CELEBRATION_EVENT = "torchcode-celebration-trigger";
export const VISUAL_USER_CUSTOMIZED_KEY = "torchcode_visual_user_customized";
export const VISUAL_SYNCED_DEFAULTS_KEY = "torchcode_visual_synced_defaults";
export const DEFAULT_HERO_VISUAL = "/visuals/anime-naruto-leaf.jpg";
export const DEFAULT_PIPELINE_VISUAL = "/visuals/wishlist-agent-core.jpg";
export const DEFAULT_BG_OPACITY = 0.36;

export const SHOWCASE_VISUAL_DEFAULTS: VisualPreferences = {
  bgVisual: "/visuals/anime-ghibli-summer.jpg",
  bgOpacity: DEFAULT_BG_OPACITY,
  heroVisual: DEFAULT_HERO_VISUAL,
  pipelineVisual: DEFAULT_PIPELINE_VISUAL,
  uiFont: "inter",
  codeFont: "jetbrains",
  motionPreset: "tactile",
  transitionPreset: "fade-slide",
  cursorEffect: "sakura",
  styleEffect: "gradient-title",
  scrollEffect: "progress-bar",
  celebrationEffect: "confetti",
  ambientEffect: "snow",
  accentPalette: "ember",
  cardStyle: "crisp",
  inputStyle: "recessed",
  buttonStyle: "pill",
  surfaceTexture: "clean",
  suggestToolbar: "ember-pill",
  brandEdition: "default",
};

export type VisualPreferences = {
  bgVisual: string;
  bgOpacity: number;
  heroVisual: string;
  pipelineVisual: string;
  uiFont: UiFontId;
  codeFont: CodeFontId;
  motionPreset: MotionPresetId;
  transitionPreset: TransitionPresetId;
  cursorEffect: CursorEffectId;
  styleEffect: StyleEffectId;
  scrollEffect: ScrollEffectId;
  celebrationEffect: CelebrationEffectId;
  ambientEffect: AmbientEffectId;
  accentPalette: AccentPaletteId;
  cardStyle: CardStyleId;
  inputStyle: InputStyleId;
  buttonStyle: ButtonStyleId;
  surfaceTexture: SurfaceTextureId;
  suggestToolbar: SuggestToolbarStyleId;
  brandEdition: BrandEditionId;
};

const VALID_MOTIONS: readonly MotionPresetId[] = ["tactile", "specular", "levitation", "ripple", "jelly", "neon"];
const VALID_TRANSITIONS: readonly TransitionPresetId[] = ["fade-slide", "zoom-spring", "blur-focus", "cyber-wipe"];
const VALID_CURSORS: readonly CursorEffectId[] = ["none", "sparkle", "sakura", "spotlight", "reticle"];
const VALID_STYLES: readonly StyleEffectId[] = ["none", "gradient-title", "neon-border", "pixel-frame", "soft-glow"];
const VALID_SCROLLS: readonly ScrollEffectId[] = ["none", "progress-bar", "card-reveal"];
const VALID_CELEBRATIONS: readonly CelebrationEffectId[] = ["confetti", "sakura-burst", "ember-sparks", "pixel-xp"];
const VALID_AMBIENTS: readonly AmbientEffectId[] = ["none", "sakura", "snow", "rain", "starlight", "embers", "aurora", "matrix"];
const VALID_ACCENTS: readonly AccentPaletteId[] = ["ember", "gemini", "claude", "emerald", "linear", "sakura"];
const VALID_CARDS: readonly CardStyleId[] = ["crisp", "liquid-glass", "elevated", "editorial", "prism", "plush"];
const VALID_INPUTS: readonly InputStyleId[] = ["recessed", "floating-glass", "underline", "luminous"];
const VALID_BUTTONS: readonly ButtonStyleId[] = ["sharp", "pill", "specular", "ghost-glow"];
const VALID_TEXTURES: readonly SurfaceTextureId[] = ["clean", "film-grain", "spotlight", "dot-grid"];
const VALID_SUGGEST_TOOLBARS: readonly SuggestToolbarStyleId[] = [
  "ember-pill",
  "liquid-glass",
  "linear-command",
  "editorial-paper",
  "goodnotes-dock",
  "cyber-hud",
];
const VALID_BRANDS: readonly BrandEditionId[] = ["default", "github", "gemini", "claude", "chatgpt"];

export function triggerCelebration(override?: CelebrationEffectId) {
  if (typeof window === "undefined") return;
  const kind = override || readVisualPreferences().celebrationEffect;
  window.dispatchEvent(new CustomEvent(CELEBRATION_EVENT, { detail: { kind } }));
}

export function hasUserCustomizedVisuals(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(VISUAL_USER_CUSTOMIZED_KEY) === "1";
  } catch {
    return false;
  }
}

function readSyncedDefaults(): VisualPreferences {
  if (typeof window === "undefined") return SHOWCASE_VISUAL_DEFAULTS;
  try {
    const raw = window.localStorage.getItem(VISUAL_SYNCED_DEFAULTS_KEY);
    if (!raw) return SHOWCASE_VISUAL_DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<VisualPreferences>;
    return { ...SHOWCASE_VISUAL_DEFAULTS, ...parsed };
  } catch {
    return SHOWCASE_VISUAL_DEFAULTS;
  }
}

export function applySyncedVisualDefaults(remote: Partial<VisualPreferences>): VisualPreferences | null {
  if (typeof window === "undefined") return null;
  const merged: VisualPreferences = { ...SHOWCASE_VISUAL_DEFAULTS, ...remote };
  try {
    window.localStorage.setItem(VISUAL_SYNCED_DEFAULTS_KEY, JSON.stringify(merged));
  } catch {
    // ignore storage errors
  }
  if (hasUserCustomizedVisuals()) return null;
  applyVisualPreferencesToDocument(merged);
  window.dispatchEvent(new CustomEvent(VISUAL_EVENT, { detail: merged }));
  return merged;
}

export function readVisualPreferences(): VisualPreferences {
  if (typeof window === "undefined") {
    return { ...SHOWCASE_VISUAL_DEFAULTS };
  }
  const base = readSyncedDefaults();
  const customized = hasUserCustomizedVisuals();
  const hasAnyStoredKey =
    customized ||
    window.localStorage.getItem(VISUAL_STORAGE_KEYS.bg) !== null ||
    window.localStorage.getItem(VISUAL_STORAGE_KEYS.ambientEffect) !== null ||
    window.localStorage.getItem(VISUAL_STORAGE_KEYS.hero) !== null;
  if (!hasAnyStoredKey) {
    return { ...base };
  }
  const rawOpacity = Number(window.localStorage.getItem(VISUAL_STORAGE_KEYS.bgOpacity));
  const bgOpacity = Number.isFinite(rawOpacity) && rawOpacity >= 0.08 && rawOpacity <= 0.72
    ? rawOpacity
    : base.bgOpacity;
  const rawUiFont = window.localStorage.getItem(VISUAL_STORAGE_KEYS.uiFont) as UiFontId | null;
  const uiFont: UiFontId = rawUiFont && rawUiFont in UI_FONT_STACKS ? rawUiFont : base.uiFont;
  const rawCodeFont = window.localStorage.getItem(VISUAL_STORAGE_KEYS.codeFont) as CodeFontId | null;
  const codeFont: CodeFontId = rawCodeFont && rawCodeFont in CODE_FONT_STACKS ? rawCodeFont : base.codeFont;

  const rawMotion = window.localStorage.getItem(VISUAL_STORAGE_KEYS.motionPreset) as MotionPresetId | null;
  const motionPreset: MotionPresetId = rawMotion && VALID_MOTIONS.includes(rawMotion) ? rawMotion : base.motionPreset;

  const rawTrans = window.localStorage.getItem(VISUAL_STORAGE_KEYS.transitionPreset) as TransitionPresetId | null;
  const transitionPreset: TransitionPresetId = rawTrans && VALID_TRANSITIONS.includes(rawTrans) ? rawTrans : base.transitionPreset;

  const rawCursor = window.localStorage.getItem(VISUAL_STORAGE_KEYS.cursorEffect) as CursorEffectId | null;
  const cursorEffect: CursorEffectId = rawCursor && VALID_CURSORS.includes(rawCursor) ? rawCursor : base.cursorEffect;

  const rawStyle = window.localStorage.getItem(VISUAL_STORAGE_KEYS.styleEffect) as StyleEffectId | null;
  const styleEffect: StyleEffectId = rawStyle && VALID_STYLES.includes(rawStyle) ? rawStyle : base.styleEffect;

  const rawScroll = window.localStorage.getItem(VISUAL_STORAGE_KEYS.scrollEffect) as ScrollEffectId | null;
  const scrollEffect: ScrollEffectId = rawScroll && VALID_SCROLLS.includes(rawScroll) ? rawScroll : base.scrollEffect;

  const rawCeleb = window.localStorage.getItem(VISUAL_STORAGE_KEYS.celebrationEffect) as CelebrationEffectId | null;
  const celebrationEffect: CelebrationEffectId = rawCeleb && VALID_CELEBRATIONS.includes(rawCeleb) ? rawCeleb : base.celebrationEffect;

  const rawAmbient = window.localStorage.getItem(VISUAL_STORAGE_KEYS.ambientEffect) as AmbientEffectId | null;
  const ambientEffect: AmbientEffectId = rawAmbient && VALID_AMBIENTS.includes(rawAmbient) ? rawAmbient : base.ambientEffect;

  const rawAccent = window.localStorage.getItem(VISUAL_STORAGE_KEYS.accentPalette) as AccentPaletteId | null;
  const accentPalette: AccentPaletteId = rawAccent && VALID_ACCENTS.includes(rawAccent) ? rawAccent : base.accentPalette;

  const rawCard = window.localStorage.getItem(VISUAL_STORAGE_KEYS.cardStyle) as CardStyleId | null;
  const cardStyle: CardStyleId = rawCard && VALID_CARDS.includes(rawCard) ? rawCard : base.cardStyle;

  const rawInput = window.localStorage.getItem(VISUAL_STORAGE_KEYS.inputStyle) as InputStyleId | null;
  const inputStyle: InputStyleId = rawInput && VALID_INPUTS.includes(rawInput) ? rawInput : base.inputStyle;

  const rawButton = window.localStorage.getItem(VISUAL_STORAGE_KEYS.buttonStyle) as ButtonStyleId | null;
  const buttonStyle: ButtonStyleId = rawButton && VALID_BUTTONS.includes(rawButton) ? rawButton : base.buttonStyle;

  const rawTexture = window.localStorage.getItem(VISUAL_STORAGE_KEYS.surfaceTexture) as SurfaceTextureId | null;
  const surfaceTexture: SurfaceTextureId = rawTexture && VALID_TEXTURES.includes(rawTexture) ? rawTexture : base.surfaceTexture;

  const rawSuggest = window.localStorage.getItem(VISUAL_STORAGE_KEYS.suggestToolbar) as SuggestToolbarStyleId | null;
  const suggestToolbar: SuggestToolbarStyleId = rawSuggest && VALID_SUGGEST_TOOLBARS.includes(rawSuggest) ? rawSuggest : base.suggestToolbar;

  const rawBrand = window.localStorage.getItem(VISUAL_STORAGE_KEYS.brandEdition) as BrandEditionId | null;
  const brandEdition: BrandEditionId = rawBrand && VALID_BRANDS.includes(rawBrand) ? rawBrand : base.brandEdition;

  const storedBg = window.localStorage.getItem(VISUAL_STORAGE_KEYS.bg);
  return {
    bgVisual: storedBg !== null ? storedBg : base.bgVisual,
    bgOpacity,
    heroVisual: window.localStorage.getItem(VISUAL_STORAGE_KEYS.hero) || base.heroVisual,
    pipelineVisual: window.localStorage.getItem(VISUAL_STORAGE_KEYS.pipeline) || base.pipelineVisual,
    uiFont,
    codeFont,
    motionPreset,
    transitionPreset,
    cursorEffect,
    styleEffect,
    scrollEffect,
    celebrationEffect,
    ambientEffect,
    accentPalette,
    cardStyle,
    inputStyle,
    buttonStyle,
    surfaceTexture,
    suggestToolbar,
    brandEdition,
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

  if (CJK_FONT_IDS.has(prefs.uiFont) || CJK_FONT_IDS.has(prefs.codeFont)) {
    ensureExpressiveCjkFontsLoaded();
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

  if (prefs.transitionPreset !== "fade-slide") root.dataset.transitionPreset = prefs.transitionPreset;
  else delete root.dataset.transitionPreset;

  if (prefs.cursorEffect !== "none") root.dataset.cursorEffect = prefs.cursorEffect;
  else delete root.dataset.cursorEffect;

  if (prefs.styleEffect !== "none") root.dataset.styleEffect = prefs.styleEffect;
  else delete root.dataset.styleEffect;

  if (prefs.scrollEffect !== "none") root.dataset.scrollEffect = prefs.scrollEffect;
  else delete root.dataset.scrollEffect;

  if (prefs.ambientEffect !== "none") root.dataset.ambientEffect = prefs.ambientEffect;
  else delete root.dataset.ambientEffect;

  if (prefs.accentPalette !== "ember") root.dataset.accentPalette = prefs.accentPalette;
  else delete root.dataset.accentPalette;

  if (prefs.cardStyle !== "crisp") root.dataset.cardStyle = prefs.cardStyle;
  else delete root.dataset.cardStyle;

  if (prefs.inputStyle !== "recessed") root.dataset.inputStyle = prefs.inputStyle;
  else delete root.dataset.inputStyle;

  if (prefs.buttonStyle !== "sharp") root.dataset.buttonStyle = prefs.buttonStyle;
  else delete root.dataset.buttonStyle;

  if (prefs.surfaceTexture !== "clean") root.dataset.surfaceTexture = prefs.surfaceTexture;
  else delete root.dataset.surfaceTexture;

  if (prefs.suggestToolbar && prefs.suggestToolbar !== "ember-pill") root.dataset.suggestToolbar = prefs.suggestToolbar;
  else delete root.dataset.suggestToolbar;

  if (prefs.brandEdition && prefs.brandEdition !== "default") root.dataset.brandEdition = prefs.brandEdition;
  else delete root.dataset.brandEdition;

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
    transitionPreset: partial.transitionPreset !== undefined ? partial.transitionPreset : current.transitionPreset,
    cursorEffect: partial.cursorEffect !== undefined ? partial.cursorEffect : current.cursorEffect,
    styleEffect: partial.styleEffect !== undefined ? partial.styleEffect : current.styleEffect,
    scrollEffect: partial.scrollEffect !== undefined ? partial.scrollEffect : current.scrollEffect,
    celebrationEffect: partial.celebrationEffect !== undefined ? partial.celebrationEffect : current.celebrationEffect,
    ambientEffect: partial.ambientEffect !== undefined ? partial.ambientEffect : current.ambientEffect,
    accentPalette: partial.accentPalette !== undefined ? partial.accentPalette : current.accentPalette,
    cardStyle: partial.cardStyle !== undefined ? partial.cardStyle : current.cardStyle,
    inputStyle: partial.inputStyle !== undefined ? partial.inputStyle : current.inputStyle,
    buttonStyle: partial.buttonStyle !== undefined ? partial.buttonStyle : current.buttonStyle,
    surfaceTexture: partial.surfaceTexture !== undefined ? partial.surfaceTexture : current.surfaceTexture,
    suggestToolbar: partial.suggestToolbar !== undefined ? partial.suggestToolbar : current.suggestToolbar,
    brandEdition: partial.brandEdition !== undefined ? partial.brandEdition : current.brandEdition,
  };
  if (typeof window !== "undefined") {
    window.localStorage.setItem(VISUAL_USER_CUSTOMIZED_KEY, "1");
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.bg, next.bgVisual || "");
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.bgOpacity, String(next.bgOpacity));
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.hero, next.heroVisual);
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.pipeline, next.pipelineVisual);
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.uiFont, next.uiFont);
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.codeFont, next.codeFont);
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.motionPreset, next.motionPreset);
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.transitionPreset, next.transitionPreset);
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.cursorEffect, next.cursorEffect);
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.styleEffect, next.styleEffect);
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.scrollEffect, next.scrollEffect);
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.celebrationEffect, next.celebrationEffect);
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.ambientEffect, next.ambientEffect);
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.accentPalette, next.accentPalette);
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.cardStyle, next.cardStyle);
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.inputStyle, next.inputStyle);
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.buttonStyle, next.buttonStyle);
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.surfaceTexture, next.surfaceTexture);
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.suggestToolbar, next.suggestToolbar);
    window.localStorage.setItem(VISUAL_STORAGE_KEYS.brandEdition, next.brandEdition);
    applyVisualPreferencesToDocument(next);
    window.dispatchEvent(new CustomEvent(VISUAL_EVENT, { detail: next }));
    // Keep public demo default visuals synced whenever the site owner updates their active visual setup
    const meta = document.querySelector<HTMLMetaElement>('meta[name="torchcode-account"]');
    if (meta?.dataset.role === "owner") {
      void fetch("/api/demo/visual-defaults", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-TorchCode-Account": meta.content,
        },
        body: JSON.stringify(next),
      }).catch(() => undefined);
    }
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
