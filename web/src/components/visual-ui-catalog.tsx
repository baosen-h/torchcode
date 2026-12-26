"use client";

import { useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Layers,
  MessageSquareMore,
  MousePointerClick,
  Palette,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  TextCursorInput,
} from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import { playSfx } from "@/lib/sound-engine";
import type {
  AccentPaletteId,
  ButtonStyleId,
  CardStyleId,
  InputStyleId,
  SuggestToolbarStyleId,
  SurfaceTextureId,
  VisualPreferences,
} from "@/lib/visual-assets";
import { VisualAssetPager } from "./visual-asset-pager";

type UiSectionId = "all" | "palette" | "card" | "input" | "button" | "texture" | "suggest-toolbar";

const ACCENT_PALETTES: {
  id: AccentPaletteId;
  nameZh: string;
  nameEn: string;
  tagZh: string;
  tagEn: string;
  descZh: string;
  descEn: string;
  swatch: string;
  solid: string;
  soft: string;
}[] = [
  {
    id: "ember",
    nameZh: "火炬暖橙 · Torch Ember",
    nameEn: "Torch Ember (Default)",
    tagZh: "默认品牌",
    tagEn: "Default",
    descZh: "TorchCode 原生余烬暖橙，在深黑石墨与浅色白卡上都具备极佳的聚焦辨识度。",
    descEn: "TorchCode's native warm ember accent — balanced contrast across dark and light modes.",
    swatch: "#e06c38",
    solid: "#c35c3c",
    soft: "rgba(224, 108, 56, 0.16)",
  },
  {
    id: "gemini",
    nameZh: "Gemini 极光蓝紫",
    nameEn: "Gemini Aurora Blue",
    tagZh: "Google 风格",
    tagEn: "Gemini Style",
    descZh: "灵感源自 Google Gemini 的冷冽星云蓝，清爽通透，阅读代码与文档极具科技感。",
    descEn: "Cool nebula blue inspired by Google Gemini — crisp and airy for code & docs.",
    swatch: "#7aa2ff",
    solid: "#4f78f6",
    soft: "rgba(122, 162, 255, 0.16)",
  },
  {
    id: "claude",
    nameZh: "Claude 暖陶土琥珀",
    nameEn: "Claude Terracotta",
    tagZh: "Anthropic 风格",
    tagEn: "Claude Style",
    descZh: "柔和温润的书卷陶土色，长时间读论文、记笔记与写推导眼睛最舒缓。",
    descEn: "Warm editorial terracotta inspired by Claude — soothing for long paper reading.",
    swatch: "#da8860",
    solid: "#c26a40",
    soft: "rgba(218, 136, 96, 0.16)",
  },
  {
    id: "emerald",
    nameZh: "ChatGPT 翡翠石墨",
    nameEn: "ChatGPT Emerald",
    tagZh: "OpenAI 风格",
    tagEn: "OpenAI Style",
    descZh: "克制冷静的信号翡翠绿，与暗哑石墨面板组合呈现专业工程工具的高级感。",
    descEn: "Calm emerald signal green paired with matte obsidian for clean developer clarity.",
    swatch: "#34d399",
    solid: "#10a37f",
    soft: "rgba(52, 211, 153, 0.16)",
  },
  {
    id: "linear",
    nameZh: "Linear 精密靛蓝",
    nameEn: "Linear Precision Indigo",
    tagZh: "Linear 风格",
    tagEn: "Linear Style",
    descZh: "顶级工程效率工具 Linear 的标志靛蓝紫，深邃优雅、高密度面板零视觉疲劳。",
    descEn: "Signature Linear indigo-violet built for high-density dark developer cockpits.",
    swatch: "#8e96ff",
    solid: "#5e6ad2",
    soft: "rgba(142, 150, 255, 0.16)",
  },
  {
    id: "sakura",
    nameZh: "樱花绯红 · Sakura Rose",
    nameEn: "Sakura Rose",
    tagZh: "动漫配色",
    tagEn: "Anime Accent",
    descZh: "明媚通透的樱绯红，搭配二次元壁纸与圆润卡片立刻点亮整站氛围。",
    descEn: "Vibrant sakura rose accent that pairs effortlessly with anime wallpapers.",
    swatch: "#fb7185",
    solid: "#e14969",
    soft: "rgba(251, 113, 133, 0.16)",
  },
];

const CARD_STYLES: {
  id: CardStyleId;
  nameZh: string;
  nameEn: string;
  tagZh: string;
  tagEn: string;
  descZh: string;
  descEn: string;
  previewClass: string;
}[] = [
  {
    id: "crisp",
    nameZh: "石墨精密 · Graphite Crisp",
    nameEn: "Graphite Crisp (Default)",
    tagZh: "默认材质",
    tagEn: "Default",
    descZh: "1px 顶部微光沿 + 哑光深石墨，信息层次干净利落，适合高密度刷题与项目列表。",
    descEn: "Crisp 1px top rim on matte graphite — clean hierarchy for dense workflows.",
    previewClass: "ui-card-demo-crisp",
  },
  {
    id: "liquid-glass",
    nameZh: "Apple 液态玻璃 · Liquid Glass",
    nameEn: "Apple Liquid Glass",
    tagZh: "通透磨砂",
    tagEn: "Frosted Glass",
    descZh: "20px 高斯模糊 + 150% 色彩饱和折射 + 玻璃高光边缘，叠加壁纸通透感拉满！",
    descEn: "20px frosted blur with 150% saturation and specular glass rim — shines over wallpapers.",
    previewClass: "ui-card-demo-glass",
  },
  {
    id: "elevated",
    nameZh: "悬浮柔影浮雕 · Soft Elevated",
    nameEn: "Soft Elevated Depth",
    tagZh: "空间层次",
    tagEn: "Depth Shadow",
    descZh: "顶部柔和渐变打光配合深沉环境投影，每张卡片稳稳浮于画布之上。",
    descEn: "Subtle top gradient sheen with deep ambient drop shadows lifting every panel.",
    previewClass: "ui-card-demo-elevated",
  },
  {
    id: "editorial",
    nameZh: "建筑线框 · Swiss Editorial",
    nameEn: "Swiss Editorial Wire",
    tagZh: "极简克制",
    tagEn: "Minimalist",
    descZh: "8px 利落几何直角 + 零多余阴影 + 清晰边框，类似 Vercel / Notion 的建筑秩序感。",
    descEn: "Tight 8px geometry, zero heavy shadows, crisp hairline structure like Vercel.",
    previewClass: "ui-card-demo-editorial",
  },
  {
    id: "prism",
    nameZh: "棱镜微光边 · Prism Rim",
    nameEn: "Prism Edge Lighting",
    tagZh: "品牌光沿",
    tagEn: "Rim Glow",
    descZh: "沿卡片顶沿注入当前品牌主色微光，随色板联动呼吸，极具旗舰产品精致度。",
    descEn: "Tints the top specular edge and soft shadow with your active brand palette.",
    previewClass: "ui-card-demo-prism",
  },
  {
    id: "plush",
    nameZh: "柔润大圆角 · Anime Plush",
    nameEn: "Soft Plush Rounded",
    tagZh: "亲和圆润",
    tagEn: "Friendly",
    descZh: "24px 饱满柔和圆角与柔和内沿高光，和软萌字体及动漫壁纸天作之合。",
    descEn: "Generous 24px soft radius and cushioned border depth for cozy anime setups.",
    previewClass: "ui-card-demo-plush",
  },
];

const INPUT_STYLES: {
  id: InputStyleId;
  nameZh: string;
  nameEn: string;
  tagZh: string;
  tagEn: string;
  descZh: string;
  descEn: string;
  previewClass: string;
}[] = [
  {
    id: "recessed",
    nameZh: "沉降精密槽 · Recessed Well",
    nameEn: "Recessed Precision (Default)",
    tagZh: "默认输入",
    tagEn: "Default",
    descZh: "经典内凹输入框与搜索槽，与卡片表面自然拉开明暗深度，聚焦边界清晰。",
    descEn: "Classic recessed input well clearly separated from elevated card surfaces.",
    previewClass: "ui-input-demo-recessed",
  },
  {
    id: "floating-glass",
    nameZh: "悬浮磨砂胶囊 · Floating Pill",
    nameEn: "Floating Glass Pill",
    tagZh: "ChatGPT / Gemini",
    tagEn: "ChatGPT / Gemini",
    descZh: "全圆角悬浮搜索胶囊 + 半透明磨砂输入框，复刻现代 AI 对话框的轻盈触感。",
    descEn: "Full-pill floating search bars and frosted inputs inspired by ChatGPT & Gemini.",
    previewClass: "ui-input-demo-glass",
  },
  {
    id: "underline",
    nameZh: "极简底线 · Editorial Line",
    nameEn: "Minimal Underline",
    tagZh: "杂志极简",
    tagEn: "Editorial",
    descZh: "去除多余四边方框，仅留底部细线并在聚焦时点亮主色，视觉极度清爽。",
    descEn: "Strips box clutter down to a razor-clean bottom hairline that lights up on focus.",
    previewClass: "ui-input-demo-underline",
  },
  {
    id: "luminous",
    nameZh: "高对比光环 · Luminous Focus",
    nameEn: "Luminous Focus Ring",
    tagZh: "聚焦强化",
    tagEn: "High Focus",
    descZh: "聚焦时释放双层品牌主色光晕，在全站快速定位当前输入光标毫无压力。",
    descEn: "Emits a crisp dual-layer accent glow ring on focus for effortless cursor tracking.",
    previewClass: "ui-input-demo-luminous",
  },
];

const BUTTON_STYLES: {
  id: ButtonStyleId;
  nameZh: string;
  nameEn: string;
  tagZh: string;
  tagEn: string;
  descZh: string;
  descEn: string;
  previewClass: string;
}[] = [
  {
    id: "sharp",
    nameZh: "工程圆角 · Engineering Crisp",
    nameEn: "Engineering Crisp (Default)",
    tagZh: "默认控件",
    tagEn: "Default",
    descZh: "10px 干脆圆角与清晰层级，兼顾工具感与阅读效率。",
    descEn: "Crisp 10px developer radius balancing clarity and click density.",
    previewClass: "ui-btn-demo-sharp",
  },
  {
    id: "pill",
    nameZh: "全圆胶囊 · Full Pill",
    nameEn: "Full Pill Controls",
    tagZh: "Claude / Gemini",
    tagEn: "Claude / Gemini",
    descZh: "全站按钮、分段开关与筛选标签统一为丝滑全圆胶囊，现代亲和力瞬间提升。",
    descEn: "Rounds all buttons, segmented controls, and pills into smooth full capsules.",
    previewClass: "ui-btn-demo-pill",
  },
  {
    id: "specular",
    nameZh: "高光立体 · Specular Bevel",
    nameEn: "Specular Tactile Bevel",
    tagZh: "Linear / Vercel",
    tagEn: "Linear / Vercel",
    descZh: "顶部金属微光斜角 + 纵向立体渐变 + 柔和着色投影，像精密实体按键般有质感。",
    descEn: "Metallic top specular bevel and subtle vertical sheen like Linear & Vercel.",
    previewClass: "ui-btn-demo-specular",
  },
  {
    id: "ghost-glow",
    nameZh: "霓虹轻透描边 · Luminous Ghost",
    nameEn: "Luminous Ghost Outline",
    tagZh: "赛博轻盈",
    tagEn: "Cyber Light",
    descZh: "用半透明品牌光晕与亮色描边替代厚重实心块，配合深色壁纸更通透。",
    descEn: "Replaces heavy solid fills with translucent accent-tinted luminous outlines.",
    previewClass: "ui-btn-demo-ghost",
  },
];

const SURFACE_TEXTURES: {
  id: SurfaceTextureId;
  nameZh: string;
  nameEn: string;
  tagZh: string;
  tagEn: string;
  descZh: string;
  descEn: string;
  previewClass: string;
}[] = [
  {
    id: "clean",
    nameZh: "纯净无噪点 · Pure Clean",
    nameEn: "Pure Clean Canvas (Default)",
    tagZh: "默认画布",
    tagEn: "Default",
    descZh: "零额外叠加层，最纯净低干扰的深色与浅色画布。",
    descEn: "Zero extra overlay layers for pure distraction-free focus.",
    previewClass: "ui-tex-demo-clean",
  },
  {
    id: "film-grain",
    nameZh: "胶片微颗粒 · Studio Film Grain",
    nameEn: "Awwwards Film Grain",
    tagZh: "Awwwards 标配",
    tagEn: "Awwwards Craft",
    descZh: "3.6% 极细纯 SVG 噪点纹理消除暗色渐变色带，赋予顶级设计站点的胶片触感。",
    descEn: "Subtle 3.6% procedural SVG noise eliminating dark banding with editorial warmth.",
    previewClass: "ui-tex-demo-grain",
  },
  {
    id: "spotlight",
    nameZh: "顶部环境聚光 · Top Ambient Beam",
    nameEn: "Top Ambient Spotlight",
    tagZh: "Vercel / Raycast",
    tagEn: "Vercel / Raycast",
    descZh: "在页面顶端洒下一束随品牌色板联动的柔和天光，让首屏自然产生纵深焦点。",
    descEn: "Casts a soft top radial spotlight synced with your brand accent palette.",
    previewClass: "ui-tex-demo-spotlight",
  },
  {
    id: "dot-grid",
    nameZh: "工程点阵画布 · Blueprint Dots",
    nameEn: "Engineering Dot Matrix",
    tagZh: "开发者画布",
    tagEn: "Dev Blueprint",
    descZh: "中心渐隐的 22px 精密点阵背景，致敬 Tensor / Raycast / Figma 工程工作台。",
    descEn: "Vignetted 22px micro dot-matrix backdrop inspired by Figma & developer studios.",
    previewClass: "ui-tex-demo-dots",
  },
];

const SUGGEST_TOOLBAR_STYLES: {
  id: SuggestToolbarStyleId;
  nameZh: string;
  nameEn: string;
  tagZh: string;
  tagEn: string;
  descZh: string;
  descEn: string;
}[] = [
  {
    id: "ember-pill",
    nameZh: "火炬暗哑胶囊 · Torch Ember Pill",
    nameEn: "Torch Ember Pill (Default)",
    tagZh: "默认样式",
    tagEn: "Default",
    descZh: "TorchCode 原生哑光深石墨悬浮胶囊配暖橙微光描边，沉浸深色阅读零刺眼。",
    descEn: "Matte obsidian capsule with a crisp warm ember rim designed for dark PDF focus.",
  },
  {
    id: "liquid-glass",
    nameZh: "Apple 液态玻璃 · Liquid Glass",
    nameEn: "Apple Liquid Glass",
    tagZh: "iPadOS Smart Script",
    tagEn: "iPadOS Smart Script",
    descZh: "致敬 iPadOS Smart Script 的 22px 液态磨砂玻璃 + 镜面高光细边，悬浮于论文上方轻盈通透。",
    descEn: "22px frosted glass with bright specular rim inspired by iPadOS Smart Script.",
  },
  {
    id: "linear-command",
    nameZh: "Linear 精密指令条 · Linear Command",
    nameEn: "Linear Command Strip",
    tagZh: "Linear / Raycast",
    tagEn: "Linear / Raycast",
    descZh: "10px 干脆工程圆角 + 顶部 1px 内高光 + 精密靛蓝选中态，紧凑高密度零冗余。",
    descEn: "Tight 10px developer chrome with crisp top inner sheen and precision indigo selection.",
  },
  {
    id: "editorial-paper",
    nameZh: "Claude / Notion 暖纸书卷 · Editorial Paper",
    nameEn: "Editorial Warm Paper",
    tagZh: "论文阅读特调",
    tagEn: "Paper Editorial",
    descZh: "温润象牙纸面配细墨边框与陶土高亮胶囊，与白底或护眼暖黄 PDF 论文浑然一体。",
    descEn: "Warm ivory parchment card with fine ink border and terracotta highlight — blends into PDFs.",
  },
  {
    id: "goodnotes-dock",
    nameZh: "GoodNotes 悬浮画板条 · GoodNotes Dock",
    nameEn: "GoodNotes Floating Dock",
    tagZh: "手写笔记风",
    tagEn: "GoodNotes Style",
    descZh: "柔和悬浮双层阴影 + 饱满立体选中胶囊 + 舒朗字距，专攻高频手写纠字切换。",
    descEn: "Soft elevated tool dock with tactile active chip and generous tap targets.",
  },
  {
    id: "cyber-hud",
    nameZh: "赛博光沿终端 · Cyber HUD",
    nameEn: "Cyber HUD Terminal",
    tagZh: "科技光沿",
    tagEn: "Tech HUD",
    descZh: "6px 利落切角 + 极光青橙双色光沿 + 等宽候选字形，在暗色技术文档上辨识度拉满。",
    descEn: "Crisp 6px angular terminal strip with cyan-amber luminous rim and mono candidate chips.",
  },
];

export const TOTAL_UI_CRAFT_COUNT =
  ACCENT_PALETTES.length +
  CARD_STYLES.length +
  INPUT_STYLES.length +
  BUTTON_STYLES.length +
  SURFACE_TEXTURES.length +
  SUGGEST_TOOLBAR_STYLES.length;

const ALL_SECTIONS: Exclude<UiSectionId, "all">[] = [
  "suggest-toolbar",
  "palette",
  "card",
  "input",
  "button",
  "texture",
];
const SECTIONS_PER_PAGE = 2;

export function VisualUiCatalog({
  prefs,
  onUpdate,
}: {
  prefs: VisualPreferences;
  onUpdate: (partial: Partial<VisualPreferences>, toastMsg: string) => void;
}) {
  const { t, locale } = useLanguage();
  const zh = locale === "zh-CN";
  const [sectionFilter, setSectionFilter] = useState<UiSectionId>("all");
  const [page, setPage] = useState(1);
  const [showBenchmark, setShowBenchmark] = useState(false);

  const visibleSections =
    sectionFilter === "all"
      ? ALL_SECTIONS.slice((page - 1) * SECTIONS_PER_PAGE, page * SECTIONS_PER_PAGE)
      : [sectionFilter];
  const totalPages = sectionFilter === "all" ? Math.ceil(ALL_SECTIONS.length / SECTIONS_PER_PAGE) : 1;

  function selectFilter(next: UiSectionId) {
    playSfx("tick");
    setSectionFilter(next);
    setPage(1);
  }

  return (
    <section className="visual-effects-section" aria-label={t("组件材质与品牌色板")}>
      {/* Concise Filter Pills + Flagship Web Benchmark Toggle */}
      <div className="visual-icon-controls">
        <div className="visual-filter-bar" role="tablist" aria-label={t("组件资产分类")}>
          {[
            { id: "all" as const, zh: `全部 (${TOTAL_UI_CRAFT_COUNT})`, en: `All (${TOTAL_UI_CRAFT_COUNT})` },
            { id: "suggest-toolbar" as const, zh: `手写候选浮条 (${SUGGEST_TOOLBAR_STYLES.length})`, en: `Inline Suggest Bar (${SUGGEST_TOOLBAR_STYLES.length})` },
            { id: "palette" as const, zh: `品牌色板 (${ACCENT_PALETTES.length})`, en: `Accent Palettes (${ACCENT_PALETTES.length})` },
            { id: "card" as const, zh: `卡片材质 (${CARD_STYLES.length})`, en: `Card Surfaces (${CARD_STYLES.length})` },
            { id: "input" as const, zh: `输入与搜索框 (${INPUT_STYLES.length})`, en: `Inputs & Search (${INPUT_STYLES.length})` },
            { id: "button" as const, zh: `按钮与胶囊 (${BUTTON_STYLES.length})`, en: `Buttons & Pills (${BUTTON_STYLES.length})` },
            { id: "texture" as const, zh: `顶级氛围质感 (${SURFACE_TEXTURES.length})`, en: `Pro Surface Polish (${SURFACE_TEXTURES.length})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={sectionFilter === tab.id}
              className={`visual-filter-pill${sectionFilter === tab.id ? " is-active" : ""}`}
              onClick={() => selectFilter(tab.id)}
            >
              {zh ? tab.zh : tab.en}
            </button>
          ))}
        </div>

        <button
          type="button"
          className="visual-equip-btn"
          onClick={() => {
            playSfx("tick");
            setShowBenchmark((v) => !v);
          }}
        >
          <Sparkles size={13} />
          {zh ? "顶级站点资产标杆指南" : "Flagship Web Asset Guide"}
          {showBenchmark ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        </button>
      </div>

      {showBenchmark && (
        <aside className="visual-benchmark-panel" aria-label={t("顶级站点资产标杆")}>
          <div className="visual-benchmark-grid">
            <div className="visual-benchmark-item">
              <strong>{zh ? "ChatGPT / Claude / Gemini 核心体验资产" : "ChatGPT / Claude / Gemini Core Craft"}</strong>
              <p>
                {zh
                  ? "语义化 OKLCH 色阶 + 悬浮胶囊输入框 + 流式微动效 + 极高可读性排版比例（不抢内容的低噪表面）。"
                  : "OKLCH semantic scales, floating pill composers, restrained micro-motion, and high-legibility optical typography."}
              </p>
            </div>
            <div className="visual-benchmark-item">
              <strong>{zh ? "Awwwards / FWA 竞赛级站点秘密武器" : "Awwwards / High-Craft Competition Assets"}</strong>
              <p>
                {zh
                  ? "1px 顶沿折射光（Specular Rim）、胶片微颗粒（Film Grain）、液态玻璃分层、弹簧物理转场与自定义品牌光标反馈。"
                  : "1px specular top rims, procedural film grain, liquid glass layers, spring physics transitions, and tactile pointer feedback."}
              </p>
            </div>
            <div className="visual-benchmark-item">
              <strong>{zh ? "专业级 Web 绝对不能缺的 5 类基础资产" : "5 Non-Negotiable Pro Web Assets"}</strong>
              <p>
                {zh
                  ? "① 语义色板与对比度 Token；② 卡片/输入/按钮统一组件皮肤；③ 光学适配字体栈；④ 清晰图标与加载骨架；⑤ 零卡顿微反馈与键盘可访问性。"
                  : "1) Semantic WCAG color tokens; 2) Cohesive card/input/button surfaces; 3) Optically balanced typography; 4) Crisp icon + skeleton kit; 5) Zero-jank feedback & keyboard a11y."}
              </p>
            </div>
          </div>
        </aside>
      )}

      {/* 0. Inline Suggest Toolbar Assets (Handwriting Candidate Bar) */}
      {visibleSections.includes("suggest-toolbar") && (
        <>
          <div className="visual-subsection-head">
            <h2>
              <MessageSquareMore size={16} />
              {zh
                ? `手写候选浮条外观 · Inline Suggest Toolbar (${SUGGEST_TOOLBAR_STYLES.length})`
                : `Inline Suggest Toolbar Styles (${SUGGEST_TOOLBAR_STYLES.length})`}
            </h2>
            <span>
              {t("自定义 PDF 手写纠字时弹出的悬浮候选条样式，实时联动阅读器与涂鸦画板")}
            </span>
          </div>
          <div className="visual-effect-grid">
            {SUGGEST_TOOLBAR_STYLES.map((item) => {
              const active = prefs.suggestToolbar === item.id;
              return (
                <article key={item.id} className={`visual-ui-card visual-effect-card${active ? " is-active" : ""}`}>
                  <div className="visual-ui-preview visual-suggest-preview" aria-hidden="true">
                    <div className="hwr-candidate-bar is-static-preview" data-suggest-style={item.id}>
                      <Sparkles size={12} className="hwr-candidate-icon" />
                      <span className="hwr-candidate-btn is-active">Hello</span>
                      <span className="hwr-candidate-btn">hello</span>
                      <span className="hwr-candidate-btn">Hell</span>
                      <span className="hwr-candidate-sep" />
                      <span className="hwr-candidate-restore">
                        <RotateCcw size={10} />
                        {zh ? "还原" : "Undo"}
                      </span>
                    </div>
                  </div>
                  <div className="visual-effect-body">
                    <div className="visual-font-card-top">
                      <strong>{zh ? item.nameZh : item.nameEn}</strong>
                      <span className="visual-font-tag">{zh ? item.tagZh : item.tagEn}</span>
                    </div>
                    <p className="visual-font-desc">{zh ? item.descZh : item.descEn}</p>
                    <div className="visual-font-foot">
                      <button
                        type="button"
                        className={`visual-equip-btn${active ? " is-active" : ""}`}
                        onClick={() =>
                          onUpdate(
                            { suggestToolbar: item.id },
                            zh ? `候选浮条外观已切换：${item.nameZh}` : `Equipped suggest toolbar: ${item.nameEn}`,
                          )
                        }
                      >
                        {active && <Check size={13} />}
                        {active ? t("当前浮条外观") : t("设为浮条外观")}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      {/* 1. Brand Accent Palettes */}
      {visibleSections.includes("palette") && (
        <>
          <div className="visual-subsection-head">
            <h2>
              <Palette size={16} />
              {zh ? `全站品牌强调色板 (${ACCENT_PALETTES.length})` : `Brand Accent Palettes (${ACCENT_PALETTES.length})`}
            </h2>
            <span>{t("一键切换整站主按钮、激活胶囊、进度条与聚焦光环配色，深浅双主题自动适配")}</span>
          </div>
          <div className="visual-effect-grid">
            {ACCENT_PALETTES.map((item) => {
              const active = prefs.accentPalette === item.id;
              return (
                <article key={item.id} className={`visual-ui-card visual-effect-card${active ? " is-active" : ""}`}>
                  <div className="visual-ui-preview" aria-hidden="true">
                    <div className="ui-palette-stage">
                      <span className="ui-palette-dot" style={{ background: item.swatch, boxShadow: `0 0 18px ${item.swatch}` }} />
                      <span className="ui-palette-pill" style={{ background: item.soft, color: item.swatch, borderColor: `${item.swatch}66` }}>
                        Active Tab
                      </span>
                      <span className="ui-palette-cta" style={{ background: item.solid }}>
                        Run · CTA
                      </span>
                    </div>
                    <div className="ui-palette-bar-track">
                      <span className="ui-palette-bar-fill" style={{ background: item.swatch, width: "68%" }} />
                    </div>
                  </div>
                  <div className="visual-effect-body">
                    <div className="visual-font-card-top">
                      <strong>{zh ? item.nameZh : item.nameEn}</strong>
                      <span className="visual-font-tag">{zh ? item.tagZh : item.tagEn}</span>
                    </div>
                    <p className="visual-font-desc">{zh ? item.descZh : item.descEn}</p>
                    <div className="visual-font-foot">
                      <button
                        type="button"
                        className={`visual-equip-btn${active ? " is-active" : ""}`}
                        onClick={() =>
                          onUpdate(
                            { accentPalette: item.id },
                            zh ? `全站主色板已切换：${item.nameZh}` : `Equipped palette: ${item.nameEn}`,
                          )
                        }
                      >
                        {active && <Check size={13} />}
                        {active ? t("当前品牌色板") : t("设为全站色板")}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      {/* 2. Card Surface Presets */}
      {visibleSections.includes("card") && (
        <>
          <div className="visual-subsection-head">
            <h2>
              <Square size={16} />
              {zh ? `卡片材质与光影 (${CARD_STYLES.length})` : `Card Surface Presets (${CARD_STYLES.length})`}
            </h2>
            <span>{t("实时生效于首页 Bento、项目库、题集、文档书架、许愿池与所有弹窗卡片")}</span>
          </div>
          <div className="visual-effect-grid">
            {CARD_STYLES.map((item) => {
              const active = prefs.cardStyle === item.id;
              return (
                <article key={item.id} className={`visual-ui-card visual-effect-card${active ? " is-active" : ""}`}>
                  <div className="visual-ui-preview is-card-stage" aria-hidden="true">
                    <div className={`ui-mini-card ${item.previewClass}`}>
                      <div className="ui-mini-card-head">
                        <span>FlashAttention v2</span>
                        <i>94%</i>
                      </div>
                      <div className="ui-mini-card-line" />
                      <div className="ui-mini-card-line short" />
                    </div>
                  </div>
                  <div className="visual-effect-body">
                    <div className="visual-font-card-top">
                      <strong>{zh ? item.nameZh : item.nameEn}</strong>
                      <span className="visual-font-tag">{zh ? item.tagZh : item.tagEn}</span>
                    </div>
                    <p className="visual-font-desc">{zh ? item.descZh : item.descEn}</p>
                    <div className="visual-font-foot">
                      <button
                        type="button"
                        className={`visual-equip-btn${active ? " is-active" : ""}`}
                        onClick={() =>
                          onUpdate(
                            { cardStyle: item.id },
                            zh ? `全站卡片材质已切换：${item.nameZh}` : `Equipped card surface: ${item.nameEn}`,
                          )
                        }
                      >
                        {active && <Check size={13} />}
                        {active ? t("当前卡片材质") : t("设为卡片材质")}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      {/* 3. Input & Search Box Presets */}
      {visibleSections.includes("input") && (
        <>
          <div className="visual-subsection-head">
            <h2>
              <TextCursorInput size={16} />
              {zh ? `输入框与搜索框资产 (${INPUT_STYLES.length})` : `Input & Search Presets (${INPUT_STYLES.length})`}
            </h2>
            <span>{t("统一升级全站搜索框、表单输入框、弹窗文本域与聚焦态反馈")}</span>
          </div>
          <div className="visual-effect-grid is-four">
            {INPUT_STYLES.map((item) => {
              const active = prefs.inputStyle === item.id;
              return (
                <article key={item.id} className={`visual-ui-card visual-effect-card${active ? " is-active" : ""}`}>
                  <div className="visual-ui-preview" aria-hidden="true">
                    <div className={`ui-mini-input-wrap ${item.previewClass}`}>
                      <Search size={13} />
                      <span>{zh ? "搜索题目或算子..." : "Search kernels..."}</span>
                      <kbd>⌘K</kbd>
                    </div>
                  </div>
                  <div className="visual-effect-body">
                    <div className="visual-font-card-top">
                      <strong>{zh ? item.nameZh : item.nameEn}</strong>
                      <span className="visual-font-tag">{zh ? item.tagZh : item.tagEn}</span>
                    </div>
                    <p className="visual-font-desc">{zh ? item.descZh : item.descEn}</p>
                    <div className="visual-font-foot">
                      <button
                        type="button"
                        className={`visual-equip-btn${active ? " is-active" : ""}`}
                        onClick={() =>
                          onUpdate(
                            { inputStyle: item.id },
                            zh ? `全站输入框风格已切换：${item.nameZh}` : `Equipped input style: ${item.nameEn}`,
                          )
                        }
                      >
                        {active && <Check size={13} />}
                        {active ? t("当前输入风格") : t("设为输入风格")}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      {/* 4. Button & Segmented Pill Presets */}
      {visibleSections.includes("button") && (
        <>
          <div className="visual-subsection-head">
            <h2>
              <MousePointerClick size={16} />
              {zh ? `按钮与分段胶囊资产 (${BUTTON_STYLES.length})` : `Button & Segmented Pill Styles (${BUTTON_STYLES.length})`}
            </h2>
            <span>{t("一键调整主按钮、次按钮、筛选胶囊与分段切换器的形态与质感")}</span>
          </div>
          <div className="visual-effect-grid is-four">
            {BUTTON_STYLES.map((item) => {
              const active = prefs.buttonStyle === item.id;
              return (
                <article key={item.id} className={`visual-ui-card visual-effect-card${active ? " is-active" : ""}`}>
                  <div className="visual-ui-preview" aria-hidden="true">
                    <div className={`ui-mini-btn-row ${item.previewClass}`}>
                      <span className="ui-mini-btn-primary">{zh ? "立即运行" : "Run"}</span>
                      <span className="ui-mini-btn-sec">{zh ? "预览" : "Docs"}</span>
                    </div>
                  </div>
                  <div className="visual-effect-body">
                    <div className="visual-font-card-top">
                      <strong>{zh ? item.nameZh : item.nameEn}</strong>
                      <span className="visual-font-tag">{zh ? item.tagZh : item.tagEn}</span>
                    </div>
                    <p className="visual-font-desc">{zh ? item.descZh : item.descEn}</p>
                    <div className="visual-font-foot">
                      <button
                        type="button"
                        className={`visual-equip-btn${active ? " is-active" : ""}`}
                        onClick={() =>
                          onUpdate(
                            { buttonStyle: item.id },
                            zh ? `全站按钮风格已切换：${item.nameZh}` : `Equipped button style: ${item.nameEn}`,
                          )
                        }
                      >
                        {active && <Check size={13} />}
                        {active ? t("当前按钮风格") : t("设为按钮风格")}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      {/* 5. Pro Surface Polish Textures */}
      {visibleSections.includes("texture") && (
        <>
          <div className="visual-subsection-head">
            <h2>
              <Layers size={16} />
              {zh ? `顶级站点氛围质感层 (${SURFACE_TEXTURES.length})` : `Pro Surface Polish (${SURFACE_TEXTURES.length})`}
            </h2>
            <span>{t("Awwwards 胶片颗粒、Vercel 顶部天光与开发者精密点阵，零卡顿纯 CSS 渲染")}</span>
          </div>
          <div className="visual-effect-grid is-four">
            {SURFACE_TEXTURES.map((item) => {
              const active = prefs.surfaceTexture === item.id;
              return (
                <article key={item.id} className={`visual-ui-card visual-effect-card${active ? " is-active" : ""}`}>
                  <div className={`visual-ui-preview ${item.previewClass}`} aria-hidden="true">
                    <span className="ui-tex-label">TorchCode Surface</span>
                  </div>
                  <div className="visual-effect-body">
                    <div className="visual-font-card-top">
                      <strong>{zh ? item.nameZh : item.nameEn}</strong>
                      <span className="visual-font-tag">{zh ? item.tagZh : item.tagEn}</span>
                    </div>
                    <p className="visual-font-desc">{zh ? item.descZh : item.descEn}</p>
                    <div className="visual-font-foot">
                      <button
                        type="button"
                        className={`visual-equip-btn${active ? " is-active" : ""}`}
                        onClick={() =>
                          onUpdate(
                            { surfaceTexture: item.id },
                            zh ? `全站氛围质感已切换：${item.nameZh}` : `Equipped surface texture: ${item.nameEn}`,
                          )
                        }
                      >
                        {active && <Check size={13} />}
                        {active ? t("当前氛围质感") : t("设为氛围质感")}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      <VisualAssetPager
        page={page}
        totalPages={totalPages}
        totalItems={ALL_SECTIONS.length}
        pageSize={SECTIONS_PER_PAGE}
        onChange={setPage}
        label={zh ? "组件资产分页" : "UI craft sections pagination"}
      />
    </section>
  );
}
