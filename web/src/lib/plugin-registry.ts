"use client";

export type InstalledPluginKind = "theme" | "feature" | "skill";

export type InstalledPlugin = {
  id: string;
  kind: InstalledPluginKind;
  name: string;
  description: string;
  enabled: boolean;
  builtin?: boolean;
  /** CSS injected into <style id="torchcode-plugin-runtime"> when enabled (themes & UI features). */
  css?: string;
  /** Accent hex preview swatch for theme plugins. */
  accentHex?: string;
  /** Reusable prompt template for custom skill plugins. */
  prompt?: string;
};

const STORAGE_KEY = "torchcode:installed_plugins_v1";
const CHANGE_EVENT = "torchcode:plugins-changed";

export const BUILTIN_TOGGLE_PLUGINS: InstalledPlugin[] = [
  {
    id: "theme-midnight-cobalt",
    kind: "theme",
    name: "深海钴蓝主题（Midnight Cobalt）",
    description: "将全站暖橙主色切换为高精密电光钴蓝，并给深色画布叠加冷夜基调；随时一键关闭或移除。",
    enabled: false,
    builtin: true,
    accentHex: "#3b82f6",
    css: `html:not([data-theme="light"]) {
  --accent-warm: #60a5fa;
  --accent-solid: #2563eb;
  --accent-solid-hover: #3b82f6;
  --surface-0: #0a0d14;
  --surface-1: #111622;
  --surface-2: #182032;
}`,
  },
  {
    id: "theme-emerald-terminal",
    kind: "theme",
    name: "极客翡翠终端主题（Emerald Terminal）",
    description: "受经典终端启发的翠绿高对比配色方案，适合长时间刷算子与看实验日志。",
    enabled: false,
    builtin: true,
    accentHex: "#10b981",
    css: `html:not([data-theme="light"]) {
  --accent-warm: #34d399;
  --accent-solid: #059669;
  --accent-solid-hover: #10b981;
  --surface-0: #090e0c;
  --surface-1: #101815;
  --surface-2: #17231e;
}`,
  },
  {
    id: "theme-warm-sepia-reading",
    kind: "theme",
    name: "暖纸夜间护眼强化（Warm Paper）",
    description: "柔和文档阅读器与代码区的高对比眩光，降低深夜阅读论文时的眼部疲劳。",
    enabled: false,
    builtin: true,
    accentHex: "#d97706",
    css: `html:not([data-theme="light"]) .document-paper,
html:not([data-theme="light"]) .pdf-canvas-wrap {
  filter: sepia(0.14) brightness(0.92) contrast(0.96);
}`,
  },
  {
    id: "feature-zen-compact",
    kind: "feature",
    name: "极简禅意高密模式（Zen Compact）",
    description: "收紧页头副标题与卡片冗余留白，一屏展示更多题目、项目与许愿条目。",
    enabled: false,
    builtin: true,
    css: `.wishlist-heading p,
.projects-title-block p,
.plugins-header p { display: none !important; }
.wishlist-row { padding: 10px 12px !important; }`,
  },
];

export function loadInstalledPlugins(): InstalledPlugin[] {
  if (typeof window === "undefined") return BUILTIN_TOGGLE_PLUGINS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return BUILTIN_TOGGLE_PLUGINS;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return BUILTIN_TOGGLE_PLUGINS;
    return parsed.filter(
      (item): item is InstalledPlugin =>
        Boolean(item && typeof item.id === "string" && typeof item.name === "string"),
    );
  } catch {
    return BUILTIN_TOGGLE_PLUGINS;
  }
}

export function saveInstalledPlugins(plugins: InstalledPlugin[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(plugins));
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
  } catch {
    // ignore storage errors
  }
}

export function subscribeInstalledPlugins(listener: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}

export function buildActivePluginCss(plugins: InstalledPlugin[]): string {
  return plugins
    .filter((plugin) => plugin.enabled && plugin.css && plugin.css.trim())
    .map((plugin) => `/* plugin:${plugin.id} */\n${plugin.css}`)
    .join("\n\n");
}

export function applyInstalledPluginsToDom(plugins: InstalledPlugin[]): void {
  if (typeof document === "undefined") return;
  const styleId = "torchcode-plugin-runtime";
  const css = buildActivePluginCss(plugins);
  let tag = document.getElementById(styleId) as HTMLStyleElement | null;
  if (!css) {
    tag?.remove();
    return;
  }
  if (!tag) {
    tag = document.createElement("style");
    tag.id = styleId;
    document.head.appendChild(tag);
  }
  tag.textContent = css;
}
