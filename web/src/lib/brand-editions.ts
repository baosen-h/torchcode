"use client";

import type {
  AccentPaletteId,
  BrandEditionId,
  ButtonStyleId,
  CardStyleId,
  CodeFontId,
  InputStyleId,
  SurfaceTextureId,
  UiFontId,
} from "./visual-assets";

export type BrandPaletteSwatch = {
  roleZh: string;
  roleEn: string;
  hex: string;
};

export type BrandIconItem = {
  id: string;
  label: string;
  svg: string;
};

export type BrandEdition = {
  id: BrandEditionId;
  name: string;
  taglineZh: string;
  taglineEn: string;
  summaryZh: string;
  summaryEn: string;
  markSvg: string;
  preview: {
    canvas: string;
    surface: string;
    elevated: string;
    border: string;
    primary: string;
    primaryText: string;
    accent: string;
    tabAccent: string;
    ink: string;
    muted: string;
    radius: string;
    buttonRadius: string;
  };
  palette: BrandPaletteSwatch[];
  typography: {
    uiLabel: string;
    codeLabel: string;
    sampleHeadingZh: string;
    sampleHeadingEn: string;
    sampleCode: string;
  };
  componentNotes: {
    cardZh: string;
    cardEn: string;
    buttonZh: string;
    buttonEn: string;
    inputZh: string;
    inputEn: string;
    iconStroke: string;
  };
  icons: BrandIconItem[];
  wholeSitePatch: {
    brandEdition: BrandEditionId;
    accentPalette: AccentPaletteId;
    uiFont: UiFontId;
    codeFont: CodeFontId;
    cardStyle: CardStyleId;
    inputStyle: InputStyleId;
    buttonStyle: ButtonStyleId;
    surfaceTexture: SurfaceTextureId;
  };
};

export const BRAND_EDITIONS: readonly BrandEdition[] = [
  {
    id: "github",
    name: "GitHub",
    taglineZh: "冷静深邃的代码仓库秩序 · 6px 精密描边与高对比状态色",
    taglineEn: "Crisp dark-canvas repository precision · 6px hairlines & high-contrast states",
    summaryZh: "完整收录深色主画布 #0D1117、次级卡片 #161B22、#30363D 细边框、#238636 主操作绿、#2F81F7 链接蓝、#F78166 标签下划线与线性代码图标集。",
    summaryEn: "Complete dark canvas #0D1117, #161B22 surfaces, #30363D hairlines, #238636 primary green, #2F81F7 link blue, #F78166 tab underline, and crisp repository icons.",
    markSvg: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2C6.48 2 2 6.58 2 12.26c0 4.53 2.87 8.37 6.84 9.73.5.09.68-.22.68-.49 0-.24-.01-.88-.01-1.72-2.78.62-3.37-1.37-3.37-1.37-.45-1.18-1.11-1.49-1.11-1.49-.91-.64.07-.63.07-.63 1 .07 1.53 1.06 1.53 1.06.9 1.57 2.35 1.12 2.92.86.09-.67.35-1.12.64-1.38-2.22-.26-4.56-1.14-4.56-5.08 0-1.12.39-2.04 1.03-2.76-.1-.26-.45-1.3.1-2.71 0 0 .84-.28 2.75 1.05A9.38 9.38 0 0 1 12 6.84c.85 0 1.71.12 2.51.35 1.91-1.33 2.75-1.05 2.75-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.64 1.03 2.76 0 3.95-2.34 4.82-4.57 5.07.36.32.68.94.68 1.9 0 1.37-.01 2.48-.01 2.82 0 .27.18.59.69.49A10.27 10.27 0 0 0 22 12.26C22 6.58 17.52 2 12 2Z"/></svg>`,
    preview: {
      canvas: "#0d1117",
      surface: "#161b22",
      elevated: "#21262d",
      border: "#30363d",
      primary: "#238636",
      primaryText: "#ffffff",
      accent: "#2f81f7",
      tabAccent: "#f78166",
      ink: "#f0f6fc",
      muted: "#8b949e",
      radius: "6px",
      buttonRadius: "6px",
    },
    palette: [
      { roleZh: "主画布", roleEn: "Canvas", hex: "#0D1117" },
      { roleZh: "卡片层", roleEn: "Surface", hex: "#161B22" },
      { roleZh: "线框边", roleEn: "Border", hex: "#30363D" },
      { roleZh: "主操作绿", roleEn: "Success CTA", hex: "#238636" },
      { roleZh: "链接蓝", roleEn: "Link Accent", hex: "#2F81F7" },
      { roleZh: "激活下划线", roleEn: "Active Tab", hex: "#F78166" },
    ],
    typography: {
      uiLabel: "Inter · System UI",
      codeLabel: "JetBrains Mono",
      sampleHeadingZh: "torchcode / 算子仓库与实验流水线",
      sampleHeadingEn: "torchcode / Kernel Repo & Pipelines",
      sampleCode: "git commit -m 'feat: fused rmsnorm'",
    },
    componentNotes: {
      cardZh: "6px 锐利圆角 · #30363D 1px 清晰描边",
      cardEn: "6px crisp radius · 1px #30363D border",
      buttonZh: "#238636 主绿按钮 + #21262D 次级按钮",
      buttonEn: "#238636 primary + #21262D secondary",
      inputZh: "#010409 凹陷输入槽 · #2F81F7 聚焦环",
      inputEn: "#010409 inset field · #2F81F7 focus ring",
      iconStroke: "1.5px",
    },
    icons: [
      { id: "gh-repo", label: "Repository", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 2.5A1.5 1.5 0 0 1 4 1h8.5v13.5H4A1.5 1.5 0 0 1 2.5 13V2.5Z"/><path d="M2.5 12.2A1.5 1.5 0 0 1 4 11h8.5"/><path d="M5.5 4.5h4"/></svg>` },
      { id: "gh-branch", label: "Branch", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="4.5" cy="3.5" r="1.75"/><circle cx="4.5" cy="12.5" r="1.75"/><circle cx="11.5" cy="5.5" r="1.75"/><path d="M4.5 5.25v5.5M11.5 7.25c0 2.5-2 3.25-7 3.25"/></svg>` },
      { id: "gh-pr", label: "Pull Request", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="4" cy="3.5" r="1.6"/><circle cx="4" cy="12.5" r="1.6"/><circle cx="12" cy="12.5" r="1.6"/><path d="M4 5.1v5.8M12 10.9V6.2A2.2 2.2 0 0 0 9.8 4H8"/><path d="M9.6 2.4 8 4l1.6 1.6"/></svg>` },
      { id: "gh-issue", label: "Issue", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="8" cy="8" r="6"/><circle cx="8" cy="8" r="1.5" fill="currentColor"/></svg>` },
      { id: "gh-code", label: "Code", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5.2 4.5 1.8 8l3.4 3.5M10.8 4.5 14.2 8l-3.4 3.5M9.2 3.2 6.8 12.8"/></svg>` },
      { id: "gh-terminal", label: "Terminal", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="1.5" y="2.5" width="13" height="11" rx="2"/><path d="M4.5 6 7 8l-2.5 2M8.5 10h3"/></svg>` },
      { id: "gh-star", label: "Star", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="m8 1.8 1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6L8 1.8Z"/></svg>` },
      { id: "gh-check", label: "Checks", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6"/><path d="m5.5 8.1 1.7 1.7 3.4-3.6"/></svg>` },
    ],
    wholeSitePatch: {
      brandEdition: "github",
      accentPalette: "emerald",
      uiFont: "inter",
      codeFont: "jetbrains",
      cardStyle: "crisp",
      inputStyle: "recessed",
      buttonStyle: "sharp",
      surfaceTexture: "clean",
    },
  },
  {
    id: "gemini",
    name: "Gemini",
    taglineZh: "澄澈蓝紫星芒与柔润大圆角 · 现代智能工作台",
    taglineEn: "Luminous sapphire-violet surfaces · soft pill geometry & starry clarity",
    summaryZh: "完整收录 #131314 深灰画布、#1E1F20 柔润卡片、#282A2C 悬浮胶囊、#8AB4F8 蓝宝石主色与蓝紫星芒渐变、Plus Jakarta Sans 与星芒图标集。",
    summaryEn: "Complete #131314 canvas, #1E1F20 soft cards, #282A2C floating pills, #8AB4F8 sapphire + blue-violet sparkle accents, Plus Jakarta Sans, and spark icons.",
    markSvg: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2c.6 5.4 4.6 9.4 10 10-5.4.6-9.4 4.6-10 10-.6-5.4-4.6-9.4-10-10 5.4-.6 9.4-4.6 10-10Z"/></svg>`,
    preview: {
      canvas: "#131314",
      surface: "#1e1f20",
      elevated: "#282a2c",
      border: "#333537",
      primary: "#8ab4f8",
      primaryText: "#062e6f",
      accent: "#a8c7fa",
      tabAccent: "#c58af9",
      ink: "#e3e3e3",
      muted: "#c4c7c5",
      radius: "16px",
      buttonRadius: "999px",
    },
    palette: [
      { roleZh: "主画布", roleEn: "Canvas", hex: "#131314" },
      { roleZh: "卡片层", roleEn: "Surface", hex: "#1E1F20" },
      { roleZh: "悬浮层", roleEn: "Elevated", hex: "#282A2C" },
      { roleZh: "星海蓝", roleEn: "Sapphire", hex: "#8AB4F8" },
      { roleZh: "流光紫", roleEn: "Spark Violet", hex: "#C58AF9" },
      { roleZh: "柔和墨色", roleEn: "Primary Ink", hex: "#E3E3E3" },
    ],
    typography: {
      uiLabel: "Plus Jakarta Sans",
      codeLabel: "JetBrains Mono",
      sampleHeadingZh: "用多模态推理与直观算子探索深度学习",
      sampleHeadingEn: "Explore ML kernels with crisp sapphire clarity",
      sampleCode: "attn = F.scaled_dot_product_attention(q, k, v)",
    },
    componentNotes: {
      cardZh: "16px 柔润圆角 · 轻悬浮表面层次",
      cardEn: "16px soft rounded cards · calm elevation",
      buttonZh: "蓝宝石全胶囊主按钮 + 柔和微光悬停",
      buttonEn: "Sapphire pill primary + soft hover tint",
      inputZh: "悬浮磨砂胶囊输入框 · 蓝光聚焦描边",
      inputEn: "Floating pill input · sapphire focus outline",
      iconStroke: "1.7px",
    },
    icons: [
      { id: "gm-spark", label: "Spark", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M8 1.5c.4 3.6 2.9 6.1 6.5 6.5-3.6.4-6.1 2.9-6.5 6.5-.4-3.6-2.9-6.1-6.5-6.5 3.6-.4 6.1-2.9 6.5-6.5Z"/></svg>` },
      { id: "gm-wand", label: "Generate", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M2.5 13.5 10 6M9 3l.6 1.4L11 5l-1.4.6L9 7l-.6-1.4L7 5l1.4-.6L9 3ZM12.5 8.5l.4.9.9.4-.9.4-.4.9-.4-.9-.9-.4.9-.4.4-.9Z"/></svg>` },
      { id: "gm-layers", label: "Context", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M8 2 14 5.3 8 8.6 2 5.3 8 2Z"/><path d="M2 8.4 8 11.7 14 8.4"/><path d="M2 11.4 8 14.5 14 11.4"/></svg>` },
      { id: "gm-compass", label: "Explore", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="8" cy="8" r="6"/><path d="m10.5 5.5-1.6 3.8-3.4 1.2 1.6-3.8 3.4-1.2Z"/></svg>` },
      { id: "gm-chat", label: "Prompt", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M2.5 4.2A2.2 2.2 0 0 1 4.7 2h6.6a2.2 2.2 0 0 1 2.2 2.2v5.1a2.2 2.2 0 0 1-2.2 2.2H6.5L3 14v-2.5h-.5V4.2Z"/></svg>` },
      { id: "gm-search", label: "Search", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="7.2" cy="7.2" r="4.6"/><path d="m10.8 10.8 3 3"/></svg>` },
      { id: "gm-bolt", label: "Flash", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M9 1.5 3.2 8.8h4.2L6.8 14.5 12.8 7.2H8.6L9 1.5Z"/></svg>` },
      { id: "gm-grid", label: "Matrix", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2" y="2" width="5" height="5" rx="1.4"/><rect x="9" y="2" width="5" height="5" rx="1.4"/><rect x="2" y="9" width="5" height="5" rx="1.4"/><rect x="9" y="9" width="5" height="5" rx="1.4"/></svg>` },
    ],
    wholeSitePatch: {
      brandEdition: "gemini",
      accentPalette: "gemini",
      uiFont: "plus-jakarta",
      codeFont: "jetbrains",
      cardStyle: "elevated",
      inputStyle: "floating-glass",
      buttonStyle: "pill",
      surfaceTexture: "spotlight",
    },
  },
  {
    id: "claude",
    name: "Claude",
    taglineZh: "暖石陶土与书卷衬线质感 · 沉浸专注长阅读",
    taglineEn: "Warm stone charcoal, terracotta clay & editorial serif reading calm",
    summaryZh: "完整收录 #1F1E1C 暖碳灰画布、#2B2926 暖陶卡片、#3E3A34 温润边框、#D97757 陶土橙主色、#ECE8DF 羊皮纸墨色、Newsreader 书卷字体与星芒图标集。",
    summaryEn: "Complete #1F1E1C warm charcoal canvas, #2B2926 stone cards, #3E3A34 borders, #D97757 terracotta accent, #ECE8DF parchment ink, Newsreader serif, and starburst icons.",
    markSvg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4"/></svg>`,
    preview: {
      canvas: "#1f1e1c",
      surface: "#2b2926",
      elevated: "#35322e",
      border: "#3e3a34",
      primary: "#d97757",
      primaryText: "#fffaf5",
      accent: "#e58d6e",
      tabAccent: "#d97757",
      ink: "#ece8df",
      muted: "#b5afa4",
      radius: "10px",
      buttonRadius: "10px",
    },
    palette: [
      { roleZh: "暖碳画布", roleEn: "Warm Charcoal", hex: "#1F1E1C" },
      { roleZh: "暖石卡片", roleEn: "Stone Surface", hex: "#2B2926" },
      { roleZh: "温润描边", roleEn: "Warm Border", hex: "#3E3A34" },
      { roleZh: "陶土主色", roleEn: "Terracotta", hex: "#D97757" },
      { roleZh: "羊皮纸白", roleEn: "Parchment Ink", hex: "#ECE8DF" },
      { roleZh: "柔和灰棕", roleEn: "Muted Stone", hex: "#B5AFA4" },
    ],
    typography: {
      uiLabel: "Inter UI · Newsreader Headings",
      codeLabel: "IBM Plex Mono",
      sampleHeadingZh: "静心推演每一行公式与反向传播细节",
      sampleHeadingEn: "Reason clearly through every derivation & kernel",
      sampleCode: "loss = F.cross_entropy(logits, targets)",
    },
    componentNotes: {
      cardZh: "10px 书卷编辑卡片 · 温润低对比边界",
      cardEn: "10px editorial cards · warm low-glare borders",
      buttonZh: "#D97757 陶土主按钮 + 暖石静谧次按钮",
      buttonEn: "#D97757 terracotta CTA + warm stone secondary",
      inputZh: "暖调凹陷书写区 · 陶土柔光聚焦",
      inputEn: "Warm recessed input · terracotta focus glow",
      iconStroke: "1.6px",
    },
    icons: [
      { id: "cl-burst", label: "Starburst", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 1.8v12.4M1.8 8h12.4M3.6 3.6l8.8 8.8M12.4 3.6l-8.8 8.8"/></svg>` },
      { id: "cl-book", label: "Reading", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M2 3.2A1.2 1.2 0 0 1 3.2 2H6.5A2.5 2.5 0 0 1 8 2.8 2.5 2.5 0 0 1 9.5 2h3.3A1.2 1.2 0 0 1 14 3.2v9.6a1.2 1.2 0 0 1-1.2 1.2H9.5A1.5 1.5 0 0 0 8 14.8 1.5 1.5 0 0 0 6.5 14H3.2A1.2 1.2 0 0 1 2 12.8V3.2Z"/><path d="M8 2.8v11.8"/></svg>` },
      { id: "cl-feather", label: "Notes", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M13.5 2.5C9.5 2.5 5 6 4 12l6-1c2.5-1.5 3.5-5 3.5-8.5Z"/><path d="M2.5 13.5 9 7"/></svg>` },
      { id: "cl-artifact", label: "Artifact", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2.2" y="2.2" width="11.6" height="11.6" rx="2.2"/><path d="M5.5 6h5M5.5 8.5h5M5.5 11h3"/></svg>` },
      { id: "cl-console", label: "Console", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M3 4.5 6.5 8 3 11.5M8.5 11.5h4.5"/></svg>` },
      { id: "cl-think", label: "Thinking", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="8" cy="7.2" r="4.5"/><path d="M6.2 13.2h3.6M6.8 11.5v1.7M9.2 11.5v1.7"/></svg>` },
      { id: "cl-shield", label: "Aligned", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M8 1.8 13 4v4c0 3.2-2.2 5.3-5 6.3-2.8-1-5-3.1-5-6.3V4l5-2.2Z"/></svg>` },
      { id: "cl-check", label: "Verified", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="m3 8.5 3.2 3.2L13 4.8"/></svg>` },
    ],
    wholeSitePatch: {
      brandEdition: "claude",
      accentPalette: "claude",
      uiFont: "inter",
      codeFont: "ibm-plex",
      cardStyle: "editorial",
      inputStyle: "recessed",
      buttonStyle: "sharp",
      surfaceTexture: "film-grain",
    },
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    taglineZh: "极简碳黑与翡翠绿胶囊 · 零干扰对话效率",
    taglineEn: "Minimal carbon neutrality, emerald accent & distraction-free flow",
    summaryZh: "完整收录 #212121 碳黑主画布、#171717 深邃侧栏、#2F2F2F 极简卡片、#3E3F4B 细边、#10A37F 翡翠主色、Fira Code 与极简几何图标集。",
    summaryEn: "Complete #212121 carbon canvas, #171717 sidebar, #2F2F2F cards, #3E3F4B borders, #10A37F emerald primary, Fira Code, and clean geometric icons.",
    markSvg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M8.5 8.5h7v7h-7z"/><path d="M12 3.5v5M20.5 12h-5M12 20.5v-5M3.5 12h5"/></svg>`,
    preview: {
      canvas: "#212121",
      surface: "#2f2f2f",
      elevated: "#383838",
      border: "#3e3f4b",
      primary: "#10a37f",
      primaryText: "#ffffff",
      accent: "#36c9a7",
      tabAccent: "#10a37f",
      ink: "#ececf1",
      muted: "#b4b4c0",
      radius: "12px",
      buttonRadius: "999px",
    },
    palette: [
      { roleZh: "碳黑画布", roleEn: "Carbon Canvas", hex: "#212121" },
      { roleZh: "深邃侧栏", roleEn: "Sidebar", hex: "#171717" },
      { roleZh: "极简卡片", roleEn: "Surface", hex: "#2F2F2F" },
      { roleZh: "翡翠主色", roleEn: "Emerald CTA", hex: "#10A37F" },
      { roleZh: "薄荷亮色", roleEn: "Mint Accent", hex: "#36C9A7" },
      { roleZh: "纯净白墨", roleEn: "Crisp Ink", hex: "#ECECF1" },
    ],
    typography: {
      uiLabel: "Inter · Geometric",
      codeLabel: "Fira Code",
      sampleHeadingZh: "干净直接的算子训练与即时评测工作台",
      sampleHeadingEn: "Clean, high-clarity workspace for rapid iteration",
      sampleCode: "out = torch.softmax(scores / math.sqrt(d_k), dim=-1)",
    },
    componentNotes: {
      cardZh: "12px 极简平面卡片 · 柔和灰度分层",
      cardEn: "12px minimal cards · crisp neutral layering",
      buttonZh: "#10A37F 翡翠全胶囊主按钮 + 极简深灰次按钮",
      buttonEn: "#10A37F emerald pill CTA + neutral dark secondary",
      inputZh: "极简悬浮胶囊输入条 · 清爽零冗余边框",
      inputEn: "Floating pill prompt bar · clean focus highlight",
      iconStroke: "1.75px",
    },
    icons: [
      { id: "gpt-knot", label: "Aperture", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="8" cy="8" r="5.8"/><path d="M5.8 5.8h4.4v4.4H5.8z"/></svg>` },
      { id: "gpt-chat", label: "Thread", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M2.5 8a5.5 5.5 0 1 1 2.2 4.4L2.2 13l.8-2.3A5.4 5.4 0 0 1 2.5 8Z"/></svg>` },
      { id: "gpt-cube", label: "Model", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M8 1.8 13.5 5v6L8 14.2 2.5 11V5L8 1.8Z"/><path d="M2.5 5 8 8.2 13.5 5M8 8.2v6"/></svg>` },
      { id: "gpt-bolt", label: "Instant", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M8.8 1.8 3.5 8.5h4.3l-.7 5.7 5.4-6.7H8.2l.6-5.7Z"/></svg>` },
      { id: "gpt-code", label: "Canvas", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M5.5 4.8 2.2 8l3.3 3.2M10.5 4.8 13.8 8l-3.3 3.2"/></svg>` },
      { id: "gpt-sliders", label: "Tune", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11"/><circle cx="5.5" cy="4.5" r="1.4" fill="currentColor"/><circle cx="10.5" cy="8" r="1.4" fill="currentColor"/><circle cx="7" cy="11.5" r="1.4" fill="currentColor"/></svg>` },
      { id: "gpt-arrow", label: "Send", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6"/><path d="M8 10.8V5.4M5.6 7.6 8 5.2l2.4 2.4"/></svg>` },
      { id: "gpt-shield", label: "Guard", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M8 1.8 13.2 4v4.1c0 3-2.1 5.1-5.2 6.1-3.1-1-5.2-3.1-5.2-6.1V4L8 1.8Z"/><path d="m5.8 8.1 1.5 1.5 3-3.1"/></svg>` },
    ],
    wholeSitePatch: {
      brandEdition: "chatgpt",
      accentPalette: "emerald",
      uiFont: "inter",
      codeFont: "fira-code",
      cardStyle: "crisp",
      inputStyle: "floating-glass",
      buttonStyle: "pill",
      surfaceTexture: "clean",
    },
  },
  {
    id: "default",
    name: "TorchCode",
    taglineZh: "原厂暗哑石墨黑与暖橙火炬 · 随时一键切回",
    taglineEn: "Signature obsidian graphite & warm Torch Ember · switch back anytime",
    summaryZh: "TorchCode 原生默认视觉方案：#0E1015 暗哑画布、#161820 精密卡片、#ED8939 暖橙主焦点、Inter + JetBrains Mono，随时一键恢复。",
    summaryEn: "TorchCode's native default kit: #0E1015 obsidian canvas, #161820 surfaces, #ED8939 Torch Ember focal accent, Inter + JetBrains Mono.",
    markSvg: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.5c3.2 4 6 7.5 6 11.4A6 6 0 1 1 6 13.9c0-2.6 1.5-5.1 3.3-7.4.2 1.8 1.1 3 2.4 3.3-.6-2.5-.5-5 .3-7.3Z"/></svg>`,
    preview: {
      canvas: "#0e1015",
      surface: "#161820",
      elevated: "#1e222d",
      border: "#2e2e35",
      primary: "#ed8939",
      primaryText: "#1a1109",
      accent: "#ed8939",
      tabAccent: "#ed8939",
      ink: "#f3f5f8",
      muted: "#9aa3b2",
      radius: "10px",
      buttonRadius: "999px",
    },
    palette: [
      { roleZh: "石墨画布", roleEn: "Obsidian", hex: "#0E1015" },
      { roleZh: "平面卡片", roleEn: "Surface", hex: "#161820" },
      { roleZh: "暗哑边框", roleEn: "Border", hex: "#2E2E35" },
      { roleZh: "火炬暖橙", roleEn: "Torch Ember", hex: "#ED8939" },
      { roleZh: "通过翠绿", roleEn: "Pass Mint", hex: "#54CC95" },
      { roleZh: "高亮主墨", roleEn: "Ink", hex: "#F3F5F8" },
    ],
    typography: {
      uiLabel: "Inter",
      codeLabel: "JetBrains Mono",
      sampleHeadingZh: "从论文与算子到可运行实验，一处完成",
      sampleHeadingEn: "From papers and kernels to runnable experiments",
      sampleCode: "torch.cuda.synchronize()",
    },
    componentNotes: {
      cardZh: "10px 平面精密卡片 · 克制 1px 描边",
      cardEn: "10px crisp precision cards · subtle 1px border",
      buttonZh: "#ED8939 暖橙主焦点 + 静谧深灰次按钮",
      buttonEn: "#ED8939 warm ember primary + quiet dark secondary",
      inputZh: "凹陷工程输入槽 · 暖橙聚焦光环",
      inputEn: "Recessed developer field · warm ember focus",
      iconStroke: "1.65px",
    },
    icons: [
      { id: "tc-flame", label: "Torch", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M8.5 1.8c2.2 2.7 4 5 4 7.7a4.5 4.5 0 1 1-9 0c0-1.7 1-3.4 2.2-4.9.2 1.2.8 2 1.8 2.2-.4-1.7-.2-3.4 1-5Z"/></svg>` },
      { id: "tc-tensor", label: "Tensor", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2" y="2" width="5" height="5" rx="1"/><rect x="9" y="2" width="5" height="5" rx="1"/><rect x="2" y="9" width="5" height="5" rx="1"/><rect x="9" y="9" width="5" height="5" rx="1"/></svg>` },
      { id: "tc-gpu", label: "Kernel", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><rect x="4" y="4" width="8" height="8" rx="1.5"/><path d="M6 1.8V4M10 1.8V4M6 12v2.2M10 12v2.2M1.8 6H4M1.8 10H4M12 6h2.2M12 10h2.2"/></svg>` },
      { id: "tc-flask", label: "Lab", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2h4M6.8 2v4.2L3.2 12.6A1.2 1.2 0 0 0 4.2 14h7.6a1.2 1.2 0 0 0 1-1.4L9.2 6.2V2"/></svg>` },
      { id: "tc-play", label: "Run Tests", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M4.2 2.8 13 8l-8.8 5.2V2.8Z"/></svg>` },
      { id: "tc-book", label: "Paper", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="3" y="1.8" width="10" height="12.4" rx="1.5"/><path d="M5.5 5.2h5M5.5 8h5M5.5 10.8h3"/></svg>` },
      { id: "tc-map", label: "Roadmap", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="3.5" cy="4" r="1.5"/><circle cx="12.5" cy="12" r="1.5"/><path d="M5 4h3.5a2 2 0 0 1 2 2v4a2 2 0 0 0 2 2"/></svg>` },
      { id: "tc-spark", label: "Agent", svg: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M8 2 9.4 6.6 14 8l-4.6 1.4L8 14l-1.4-4.6L2 8l4.6-1.4L8 2Z"/></svg>` },
    ],
    wholeSitePatch: {
      brandEdition: "default",
      accentPalette: "ember",
      uiFont: "inter",
      codeFont: "jetbrains",
      cardStyle: "crisp",
      inputStyle: "recessed",
      buttonStyle: "pill",
      surfaceTexture: "clean",
    },
  },
];

export const TOTAL_BRAND_EDITION_COUNT = BRAND_EDITIONS.length;

export function getBrandEdition(id: BrandEditionId): BrandEdition {
  return BRAND_EDITIONS.find((b) => b.id === id) || BRAND_EDITIONS[BRAND_EDITIONS.length - 1];
}
