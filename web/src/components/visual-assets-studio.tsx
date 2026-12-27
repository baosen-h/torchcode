"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  ArrowLeft,
  Check,
  Image as ImageIcon,
  Layers,
  Link2,
  Maximize2,
  Palette,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Type,
  Upload,
  Wand2,
  X,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import { useLibraryIdentity } from "./library-provider";
import { playSfx } from "@/lib/sound-engine";
import {
  compressUploadedWallpaper,
  DEFAULT_BG_OPACITY,
  DEFAULT_HERO_VISUAL,
  DEFAULT_PIPELINE_VISUAL,
  readCustomVisuals,
  readVisualPreferences,
  saveCustomVisuals,
  updateVisualPreference,
  type CustomVisualAsset,
  type VisualAssetItem,
  type VisualPreferences,
} from "@/lib/visual-assets";
import { LoadingState } from "./loading-state";
import { Slider } from "./primitives-overlays";
import { VisualCategoryPager } from "./visual-category-pager";
import { TOTAL_BRAND_EDITION_COUNT } from "@/lib/brand-editions";
import { TOTAL_EFFECT_COUNT } from "./visual-effects-catalog";
import { TOTAL_FONT_COUNT } from "./visual-fonts-catalog";
import { TOTAL_ICON_COUNT } from "./visual-icon-catalog";
import { TOTAL_UI_CRAFT_COUNT } from "./visual-ui-catalog";

const VisualBrandCatalog = dynamic(
  () => import("./visual-brand-catalog").then((m) => m.VisualBrandCatalog),
  { loading: LoadingState },
);
const VisualEffectsCatalog = dynamic(
  () => import("./visual-effects-catalog").then((m) => m.VisualEffectsCatalog),
  { loading: LoadingState },
);
const VisualFontsCatalog = dynamic(
  () => import("./visual-fonts-catalog").then((m) => m.VisualFontsCatalog),
  { loading: LoadingState },
);
const VisualIconCatalog = dynamic(
  () => import("./visual-icon-catalog").then((m) => m.VisualIconCatalog),
  { loading: LoadingState },
);
const VisualUiCatalog = dynamic(
  () => import("./visual-ui-catalog").then((m) => m.VisualUiCatalog),
  { loading: LoadingState },
);

export type VisualManifest = {
  anchor?: {
    name?: string;
    palette?: Record<string, string>;
    material?: string;
    theme_blending?: string;
  };
  assets: VisualAssetItem[];
};

type CategoryFilter = "anime" | "ai-persona" | "3d" | "custom";

export function VisualAssetsStudio({
  initialManifest = null,
}: {
  initialManifest?: VisualManifest | null;
} = {}) {
  const { t, locale } = useLanguage();
  const { account } = useLibraryIdentity();
  const isGuest = account?.role === "guest";
  const zh = locale === "zh-CN";
  const [manifest, setManifest] = useState<VisualManifest | null>(() => initialManifest);
  const [loading, setLoading] = useState(() => !initialManifest);
  const [studioTab, setStudioTab] = useState<"brands" | "wallpapers" | "components" | "icons" | "fonts" | "effects">("wallpapers");
  const [category, setCategory] = useState<CategoryFilter>("anime");
  const studioPrefsReady = useRef(false);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      try {
        const savedTab = window.localStorage.getItem("torchcode_visual_studio_tab");
        if (
          savedTab === "brands" ||
          savedTab === "wallpapers" ||
          savedTab === "components" ||
          savedTab === "icons" ||
          savedTab === "fonts" ||
          savedTab === "effects"
        ) {
          setStudioTab(savedTab);
        }
        const savedCat = window.localStorage.getItem("torchcode_visual_studio_cat");
        if (savedCat === "ai-persona" || savedCat === "anime" || savedCat === "3d" || savedCat === "custom") {
          setCategory(savedCat);
        }
      } catch {
        // ignore
      } finally {
        studioPrefsReady.current = true;
      }
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!studioPrefsReady.current) return;
    try {
      window.localStorage.setItem("torchcode_visual_studio_tab", studioTab);
      window.localStorage.setItem("torchcode_visual_studio_cat", category);
    } catch {
      // ignore
    }
  }, [studioTab, category]);
  const [prefs, setPrefs] = useState<VisualPreferences>(() => readVisualPreferences());
  const [customs, setCustoms] = useState<CustomVisualAsset[]>([]);
  const [urlDraft, setUrlDraft] = useState("");
  const [nameDraft, setNameDraft] = useState("");
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [lightbox, setLightbox] = useState<{ title: string; url: string; subtitle: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setPrefs(readVisualPreferences());
      setCustoms(readCustomVisuals());
    });
    if (initialManifest) return () => { active = false; };
    api<VisualManifest>("/visual-assets")
      .then((res) => {
        if (active) setManifest(res);
      })
      .catch(() => {
        if (active) setManifest({ assets: [] });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [initialManifest]);

  const builtInAssets: VisualAssetItem[] = manifest?.assets ?? [];
  const customAsItems: VisualAssetItem[] = customs.map((item) => ({
    id: item.id,
    filename: item.name,
    url: item.url,
    category: "custom",
    recommended_slot: "background",
    style: item.name,
    style_en: item.name,
    surface: "自定义壁纸 · 全站 / 首页 / 流水线可用",
    surface_en: "Custom wallpaper · All slots",
    generator: "Custom",
    status: "active",
    summary: "你本地上传或导入的网络壁纸，支持一键设为全站氛围背景、首页 Hero 或流水线背景。",
    summary_en: "Your uploaded or imported custom wallpaper — equippable across global wallpaper, Hero, or Pipeline.",
  }));

  const allItems = [...customAsItems, ...builtInAssets];
  const aiPersonaCount = builtInAssets.filter((item) => item.category === "ai-persona").length;
  const animeCount = builtInAssets.filter((item) => item.category === "anime").length;
  const craft3dCount = builtInAssets.filter((item) => item.category === "3d").length;

  const wallpaperCategories = [
    { id: "anime" as const, label: zh ? `经典动漫与游戏 (${animeCount})` : `Anime & Games (${animeCount})` },
    { id: "ai-persona" as const, label: zh ? `AI 拟人角色 (${aiPersonaCount})` : `AI Personas (${aiPersonaCount})` },
    { id: "3d" as const, label: zh ? `精密暗哑 3D (${craft3dCount})` : `Obsidian 3D (${craft3dCount})` },
    { id: "custom" as const, label: zh ? `我的自定义 (${customs.length})` : `Custom (${customs.length})` },
  ];

  const visibleItems = allItems.filter((item) => {
    if (category === "custom") return item.category === "custom";
    if (category === "ai-persona") return item.category === "ai-persona";
    if (category === "anime") return item.category === "anime";
    return item.category === "3d";
  });

  function equip(slot: "bg" | "hero" | "pipeline", url: string, label: string) {
    playSfx("tick");
    const next =
      slot === "bg"
        ? updateVisualPreference({ bgVisual: prefs.bgVisual === url ? "" : url })
        : slot === "hero"
          ? updateVisualPreference({ heroVisual: url })
          : updateVisualPreference({ pipelineVisual: url });
    setPrefs(next);
    if (slot === "bg" && !next.bgVisual) {
      toast.success(zh ? "已清除全站背景壁纸" : "Cleared global wallpaper");
      return;
    }
    toast.success(
      slot === "bg"
        ? (zh ? `已将「${label}」设为全站氛围背景` : `Equipped "${label}" as global wallpaper`)
        : slot === "hero"
          ? (zh ? `已将「${label}」设为首页 Hero` : `Equipped "${label}" on Overview Hero`)
          : (zh ? `已将「${label}」设为流水线背景` : `Equipped "${label}" on Pipeline`),
    );
  }

  function handleOpacityChange(value: number) {
    const next = updateVisualPreference({ bgOpacity: value });
    setPrefs(next);
  }

  function resetAllVisuals() {
    playSfx("tick");
    const next = updateVisualPreference({
      bgVisual: "",
      bgOpacity: DEFAULT_BG_OPACITY,
      heroVisual: DEFAULT_HERO_VISUAL,
      pipelineVisual: DEFAULT_PIPELINE_VISUAL,
      uiFont: "inter",
      codeFont: "jetbrains",
      motionPreset: "tactile",
      transitionPreset: "fade-slide",
      cursorEffect: "none",
      styleEffect: "none",
      scrollEffect: "none",
      celebrationEffect: "confetti",
      ambientEffect: "none",
      accentPalette: "ember",
      cardStyle: "crisp",
      inputStyle: "recessed",
      buttonStyle: "sharp",
      surfaceTexture: "clean",
      suggestToolbar: "ember-pill",
      brandEdition: "default",
    });
    setPrefs(next);
    toast.success(zh ? "已恢复默认暗哑视觉配置" : "Restored default visual assets");
  }

  async function handleFileUpload(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error(zh ? "请选择 PNG / JPG / WebP 图片文件" : "Please select an image file");
      return;
    }
    setUploading(true);
    try {
      const dataUrl = await compressUploadedWallpaper(file);
      const entry: CustomVisualAsset = {
        id: `custom-${Date.now()}`,
        name: nameDraft.trim() || file.name.replace(/\.[^.]+$/, ""),
        url: dataUrl,
        createdAt: new Date().toISOString(),
      };
      const updated = [entry, ...customs];
      setCustoms(updated);
      saveCustomVisuals(updated);
      const next = updateVisualPreference({ bgVisual: dataUrl });
      setPrefs(next);
      setNameDraft("");
      setShowCustomForm(false);
      toast.success(zh ? `已导入并设为全站背景：${entry.name}` : `Imported & equipped wallpaper: ${entry.name}`);
    } catch {
      toast.error(zh ? "图片处理失败，请换一张较小的图片重试" : "Failed to process image");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function handleAddUrl() {
    const raw = urlDraft.trim();
    if (!/^https?:\/\/.+/i.test(raw)) {
      toast.error(zh ? "请输入有效的 http(s) 图片链接" : "Enter a valid http(s) image URL");
      return;
    }
    const entry: CustomVisualAsset = {
      id: `custom-${Date.now()}`,
      name: nameDraft.trim() || (zh ? "网络动漫壁纸" : "Web Wallpaper"),
      url: raw,
      createdAt: new Date().toISOString(),
    };
    const updated = [entry, ...customs];
    setCustoms(updated);
    saveCustomVisuals(updated);
    const next = updateVisualPreference({ bgVisual: raw });
    setPrefs(next);
    setUrlDraft("");
    setNameDraft("");
    setShowCustomForm(false);
    toast.success(zh ? `已添加并设为全站背景：${entry.name}` : `Added & equipped wallpaper: ${entry.name}`);
  }

  function removeCustomAsset(id: string, url: string) {
    const updated = customs.filter((item) => item.id !== id);
    setCustoms(updated);
    saveCustomVisuals(updated);
    if (prefs.bgVisual === url) {
      setPrefs(updateVisualPreference({ bgVisual: "" }));
    }
    toast.success(zh ? "已删除自定义壁纸" : "Removed custom wallpaper");
  }

  if (isGuest) {
    return (
      <main className="visual-assets-page">
        <div className="visual-assets-shell">
          <header className="visual-assets-header">
            <div className="visual-assets-title-group">
              <div className="visual-assets-kicker">
                <Palette size={14} />
                <span>{zh ? "公开演示站视觉方案已自动同步" : "Public Demo Visuals Synced"}</span>
              </div>
              <h1>{zh ? "视觉资产工坊仅对站点所有者开放" : "Visual Assets Studio is Owner-Only"}</h1>
              <p>
                {zh
                  ? "公开体验站统一呈现当前精选视觉主题与动效；本地自部署 TorchCode 后即可自由切换全部壁纸、字体与动效资产。"
                  : "The public demo showcases the curated site-wide visual theme automatically. Self-host TorchCode locally to customize wallpapers, fonts, and effects."}
              </p>
            </div>
            <div className="visual-assets-header-actions">
              <Link className="button button-primary" href="/">
                <ArrowLeft size={14} />
                {t("返回总览")}
              </Link>
            </div>
          </header>
        </div>
      </main>
    );
  }

  return (
    <main className="visual-assets-page">
      <div className="visual-assets-shell">
        <header className="visual-assets-header">
          <div className="visual-assets-title-group">
            <div className="visual-assets-kicker">
              <Palette size={14} />
              <span>{t("视觉资产工坊 · 多风格动漫与壁纸系统")}</span>
            </div>
            <h1>{t("视觉资产与全站背景")}</h1>
            <p>
              {t(
                "精选 AI 拟人角色（DeepSeek 鲸鱼娘、Claude 酱 & Clawd、GPT 龙娘）、经典动漫与游戏（航海王、火影、高达、芙莉莲、原神、龙猫）及 3D 材质，兼具护眼暗调与明媚高饱和色彩，也可一键导入任意自定义壁纸。",
              )}
            </p>
          </div>
          <div className="visual-assets-header-actions">
            <button
              type="button"
              className="button button-primary"
              onClick={() => setShowCustomForm((open) => !open)}
            >
              <Upload size={14} />
              {t("导入自定义壁纸")}
            </button>
            <button type="button" className="button" onClick={resetAllVisuals}>
              <RotateCcw size={14} />
              {t("恢复默认")}
            </button>
            <Link className="button" href={isGuest ? "/" : "/wishlist"}>
              <ArrowLeft size={14} />
              {isGuest ? t("返回总览") : t("返回许愿池")}
            </Link>
          </div>
        </header>

        {/* Top-level Studio Mode Tabs: Brand Editions / Wallpapers / UI Craft / UI Icons / Fonts / Effects */}
        <div className="visual-studio-tabs" role="tablist" aria-label={t("视觉资产模块切换")}>
          <button
            type="button"
            role="tab"
            aria-selected={studioTab === "brands"}
            className={`visual-studio-tab${studioTab === "brands" ? " is-active" : ""}`}
            onClick={() => { playSfx("tick"); setStudioTab("brands"); }}
          >
            <Layers size={15} />
            {zh ? `品牌整套 (${TOTAL_BRAND_EDITION_COUNT})` : `Brand Editions (${TOTAL_BRAND_EDITION_COUNT})`}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={studioTab === "wallpapers"}
            className={`visual-studio-tab${studioTab === "wallpapers" ? " is-active" : ""}`}
            onClick={() => { playSfx("tick"); setStudioTab("wallpapers"); }}
          >
            <ImageIcon size={15} />
            {zh ? `壁纸与背景 (${allItems.length})` : `Wallpapers (${allItems.length})`}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={studioTab === "components"}
            className={`visual-studio-tab${studioTab === "components" ? " is-active" : ""}`}
            onClick={() => { playSfx("tick"); setStudioTab("components"); }}
          >
            <SlidersHorizontal size={15} />
            {zh ? `组件与色板 (${TOTAL_UI_CRAFT_COUNT})` : `UI Craft (${TOTAL_UI_CRAFT_COUNT})`}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={studioTab === "icons"}
            className={`visual-studio-tab${studioTab === "icons" ? " is-active" : ""}`}
            onClick={() => { playSfx("tick"); setStudioTab("icons"); }}
          >
            <Sparkles size={15} />
            {zh ? `UI 图标库 (${TOTAL_ICON_COUNT})` : `UI Icons (${TOTAL_ICON_COUNT})`}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={studioTab === "fonts"}
            className={`visual-studio-tab${studioTab === "fonts" ? " is-active" : ""}`}
            onClick={() => { playSfx("tick"); setStudioTab("fonts"); }}
          >
            <Type size={15} />
            {zh ? `字体资产 (${TOTAL_FONT_COUNT})` : `Font Library (${TOTAL_FONT_COUNT})`}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={studioTab === "effects"}
            className={`visual-studio-tab${studioTab === "effects" ? " is-active" : ""}`}
            onClick={() => { playSfx("tick"); setStudioTab("effects"); }}
          >
            <Zap size={15} />
            {zh ? `动效与特效 (${TOTAL_EFFECT_COUNT})` : `Motion & Effects (${TOTAL_EFFECT_COUNT})`}
          </button>
        </div>

        {studioTab === "brands" ? (
          <VisualBrandCatalog
            prefs={prefs}
            onUpdate={(partial, toastMsg) => {
              setPrefs(updateVisualPreference(partial));
              toast.success(toastMsg);
            }}
          />
        ) : studioTab === "components" ? (
          <VisualUiCatalog
            prefs={prefs}
            onUpdate={(partial, toastMsg) => {
              playSfx("tick");
              setPrefs(updateVisualPreference(partial));
              toast.success(toastMsg);
            }}
          />
        ) : studioTab === "icons" ? (
          <VisualIconCatalog />
        ) : studioTab === "fonts" ? (
          <VisualFontsCatalog
            uiFont={prefs.uiFont}
            codeFont={prefs.codeFont}
            onSelectUiFont={(uiFont) => {
              playSfx("tick");
              setPrefs(updateVisualPreference({ uiFont }));
              toast.success(zh ? "已切换全站界面字体" : "Updated site-wide UI font");
            }}
            onSelectCodeFont={(codeFont) => {
              playSfx("tick");
              setPrefs(updateVisualPreference({ codeFont }));
              toast.success(zh ? "已切换全站代码等宽字体" : "Updated site-wide code font");
            }}
          />
        ) : studioTab === "effects" ? (
          <VisualEffectsCatalog
            prefs={prefs}
            onUpdate={(partial, toastMsg) => {
              playSfx("tick");
              setPrefs(updateVisualPreference(partial));
              toast.success(toastMsg);
            }}
          />
        ) : (
        <>
        {/* Live Equipped Slots & Opacity Control Bar */}
        <section className="visual-control-bar" aria-label={t("当前生效的视觉配置")}>
          <div className="visual-slot-pill">
            <span className="visual-slot-label">{t("全站背景")}</span>
            {prefs.bgVisual ? (
              <span className="visual-slot-value is-active">
                <Check size={13} />
                {t("已启用")}
                <button
                  type="button"
                  className="visual-slot-clear"
                  onClick={() => {
                    setPrefs(updateVisualPreference({ bgVisual: "" }));
                    toast.success(zh ? "已关闭全站背景" : "Disabled global wallpaper");
                  }}
                >
                  {t("关闭")}
                </button>
              </span>
            ) : (
              <span className="visual-slot-value">{t("纯暗哑画布（点击下方卡片启用）")}</span>
            )}
          </div>

          <div className="visual-opacity-control">
            <label htmlFor="tc-wallpaper-opacity">
              {t("背景氛围浓度")}
              <strong>{Math.round(prefs.bgOpacity * 100)}%</strong>
            </label>
            <Slider
              id="tc-wallpaper-opacity"
              aria-label={t("背景氛围浓度")}
              min={10}
              max={68}
              step={2}
              value={[Math.round(prefs.bgOpacity * 100)]}
              onValueChange={([v]) => handleOpacityChange(v / 100)}
            />
          </div>

          <div className="visual-palette-swatches">
            {Object.entries(manifest?.anchor?.palette ?? {
              canvas_dark: "#0B0C0E",
              accent_ember: "#E06C38",
              accent_mint: "#54CC95",
            }).map(([key, hex]) => (
              <span key={key} className="visual-swatch">
                <i style={{ background: hex }} />
                {hex}
              </span>
            ))}
          </div>
        </section>

        {/* Custom Wallpaper Upload / Web URL Import Panel */}
        {showCustomForm && (
          <section className="visual-custom-panel" aria-label={t("导入自定义壁纸")}>
            <div className="visual-custom-panel-head">
              <strong>
                <Sparkles size={15} />
                {t("添加你喜欢的动漫角色或任意网络/本地壁纸")}
              </strong>
              <button
                type="button"
                className="icon-button"
                aria-label={t("关闭")}
                onClick={() => setShowCustomForm(false)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="visual-custom-grid">
              <label className="visual-custom-field">
                <span>{t("壁纸名称（可选）")}</span>
                <input
                  type="text"
                  className="field"
                  placeholder={zh ? "例如：鲁路修暗夜、哆啦A梦星空…" : "e.g. Lelouch Night, Doraemon Sky..."}
                  value={nameDraft}
                  onChange={(event) => setNameDraft(event.target.value)}
                />
              </label>
              <label className="visual-custom-field">
                <span>{t("粘贴网络图片直链 URL")}</span>
                <div className="visual-custom-url-row">
                  <input
                    type="url"
                    className="field"
                    placeholder="https://example.com/wallpaper.jpg"
                    value={urlDraft}
                    onChange={(event) => setUrlDraft(event.target.value)}
                  />
                  <button type="button" className="button button-primary" onClick={handleAddUrl}>
                    <Link2 size={14} />
                    {t("导入并应用")}
                  </button>
                </div>
              </label>
              <div className="visual-custom-upload-box">
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(event) => void handleFileUpload(event.target.files?.[0])}
                />
                <button
                  type="button"
                  className="button"
                  disabled={uploading}
                  onClick={() => fileRef.current?.click()}
                >
                  <Upload size={14} />
                  {uploading ? t("正在处理图片…") : t("从本机选择图片上传")}
                </button>
                <small>{t("自动压缩至 1600px 高清 JPEG，保存在当前浏览器本地。")}</small>
              </div>
            </div>
          </section>
        )}

        {/* Direct category filter pills (no "All" dump) */}
        <div className="visual-filter-bar" role="tablist" aria-label={t("视觉风格筛选")}>
          {wallpaperCategories.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={category === tab.id}
              className={`visual-filter-pill${category === tab.id ? " is-active" : ""}`}
              onClick={() => { playSfx("tick"); setCategory(tab.id); }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Spacious Gallery Grid */}
        {loading ? (
          <div className="visual-empty-state">
            <ImageIcon size={24} />
            <p>{t("正在加载视觉资产库…")}</p>
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="visual-empty-state">
            <ImageIcon size={24} />
            <p>{category === "custom" ? t("还没有自定义壁纸，点击右上角「导入自定义壁纸」上传或贴链接即可。") : t("暂无可展示的视觉资产。")}</p>
          </div>
        ) : (
          <section className="visual-gallery-grid" aria-label={t("视觉资产卡片列表")}>
            {visibleItems.map((asset) => {
              const title = zh ? (asset.style || asset.filename) : (asset.style_en || asset.style || asset.filename);
              const surface = zh ? asset.surface : (asset.surface_en || asset.surface);
              const summary = zh ? asset.summary : (asset.summary_en || asset.summary);
              const isBg = prefs.bgVisual === asset.url;
              const isHero = prefs.heroVisual === asset.url;
              const isPipe = prefs.pipelineVisual === asset.url;

              return (
                <article
                  key={asset.id}
                  className={`visual-card${isBg ? " is-equipped-bg" : ""}`}
                >
                  <button
                    type="button"
                    className="visual-card-media"
                    aria-label={zh ? `大图预览 ${title}` : `Preview ${title}`}
                    onClick={() => setLightbox({ title, url: asset.url, subtitle: summary })}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={asset.url} alt={title} loading="lazy" />
                    <span className="visual-card-zoom-hint">
                      <Maximize2 size={13} />
                      {t("查看大图")}
                    </span>
                    <span className="visual-card-tag">
                      {asset.category === "custom"
                        ? t("自定义")
                        : asset.category === "ai-persona"
                          ? t("AI 拟人")
                          : asset.category === "anime"
                            ? t("动漫游戏")
                            : t("3D 材质")}
                    </span>
                  </button>

                  <div className="visual-card-body">
                    <div className="visual-card-head">
                      <h2>{title}</h2>
                      {asset.category === "custom" && (
                        <button
                          type="button"
                          className="icon-button visual-card-delete"
                          aria-label={t("删除自定义壁纸")}
                          onClick={() => removeCustomAsset(asset.id, asset.url)}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                    <div className="visual-card-surface">{surface}</div>
                    <p className="visual-card-summary">{summary}</p>

                    <div className="visual-card-actions">
                      <button
                        type="button"
                        className={`visual-equip-btn${isBg ? " is-active" : ""}`}
                        onClick={() => equip("bg", asset.url, title)}
                      >
                        <Layers size={13} />
                        {isBg ? t("当前全站背景") : t("设为全站背景")}
                      </button>
                      <button
                        type="button"
                        className={`visual-equip-btn${isHero ? " is-active" : ""}`}
                        onClick={() => equip("hero", asset.url, title)}
                      >
                        <Sparkles size={13} />
                        {isHero ? t("当前首页") : t("设为首页")}
                      </button>
                      <button
                        type="button"
                        className={`visual-equip-btn${isPipe ? " is-active" : ""}`}
                        onClick={() => equip("pipeline", asset.url, title)}
                      >
                        <Wand2 size={13} />
                        {isPipe ? t("当前流水线") : t("设为流水线")}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </section>
        )}
        <VisualCategoryPager
          categories={wallpaperCategories}
          activeId={category}
          onChange={setCategory}
          label={zh ? "壁纸分类底部分页" : "Wallpaper category switcher"}
        />
        </>
        )}

        {/* Fullscreen Lightbox */}
        {lightbox && (
          <div
            className="visual-lightbox"
            role="dialog"
            aria-modal="true"
            aria-label={lightbox.title}
            onClick={() => setLightbox(null)}
          >
            <div className="visual-lightbox-inner" onClick={(event) => event.stopPropagation()}>
              <div className="visual-lightbox-head">
                <div>
                  <strong>{lightbox.title}</strong>
                  <p>{lightbox.subtitle}</p>
                </div>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t("关闭")}
                  onClick={() => setLightbox(null)}
                >
                  <X size={18} />
                </button>
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={lightbox.url} alt={lightbox.title} />
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
