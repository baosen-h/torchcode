"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  BookOpen,
  Compass,
  Files,
  FolderTree,
  Layers,
  LayoutDashboard,
  Moon,
  Palette,
  Search,
  Settings2,
  Sparkles,
  Sun,
  Wand2,
} from "lucide-react";
import { toast } from "sonner";
import { problemTitle } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import { pickFreshProblem } from "@/lib/random-problem";
import { playSfx } from "@/lib/sound-engine";
import { useAppTheme } from "@/lib/theme";
import {
  readVisualPreferences,
  triggerCelebration,
  updateVisualPreference,
} from "@/lib/visual-assets";
import { useLibrary } from "./library-provider";

type PaletteGroup = "navigate" | "craft" | "problem";

type PaletteItem = {
  id: string;
  group: PaletteGroup;
  label: string;
  hint: string;
  keywords?: string;
  href?: string;
  action?: () => void;
  icon: "route" | "problem" | "fresh" | "theme" | "palette" | "sparkle" | "home" | "wish";
};

function CommandPaletteDialog({ freshSeed, onClose }: { freshSeed: number; onClose: () => void }) {
  const { locale } = useLanguage();
  const { theme, toggleTheme } = useAppTheme();
  const zh = locale === "zh-CN";
  const router = useRouter();
  const { tasks, account, ensureSearchView } = useLibrary();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void ensureSearchView().catch(() => undefined);
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [ensureSearchView]);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLocaleLowerCase();
    const fresh = tasks.length
      ? pickFreshProblem(tasks, freshSeed)
      : undefined;
    const routes: PaletteItem[] = [
      ...(fresh ? [{
        id: "action-fresh",
        group: "navigate" as const,
        label: zh ? `发现一个新主题：${problemTitle(fresh, locale)}` : `Discover fresh: ${problemTitle(fresh, locale)}`,
        hint: zh ? "推荐" : "Fresh",
        keywords: "fresh random discover 推荐 发现",
        href: `/problems/${encodeURIComponent(fresh.id)}`,
        icon: "fresh" as const,
      }] : []),
      { id: "nav-home", group: "navigate", label: zh ? "工作台总览" : "Workspace Overview", hint: "/", keywords: "home overview dashboard 总览 首页", href: "/", icon: "home" },
      { id: "nav-problems", group: "navigate", label: zh ? "题库" : "Problems", hint: "/problems", keywords: "problems bank 题库 刷题", href: "/problems", icon: "route" },
      { id: "nav-plans", group: "navigate", label: zh ? "题集" : "Study Plans", hint: "/study-plans", keywords: "plans courses 题集 课程", href: "/study-plans", icon: "route" },
      { id: "nav-projects", group: "navigate", label: zh ? "项目库" : "Projects", hint: "/projects", keywords: "projects wsl gpu 项目库 实战", href: "/projects", icon: "route" },
      { id: "nav-documents", group: "navigate", label: zh ? "文档阅读" : "Documents", hint: "/documents", keywords: "docs pdf reader 文档 书架", href: "/documents", icon: "route" },
      { id: "nav-visuals", group: "navigate", label: zh ? "视觉资产工坊" : "Visual Assets Studio", hint: "/visual-assets", keywords: "visual assets wallpaper font glass palette 视觉 外观 壁纸 字体 组件", href: "/visual-assets", icon: "palette" },
      { id: "nav-wishlist", group: "navigate", label: zh ? "许愿池" : "Wish Pool", hint: "/wishlist", keywords: "wishlist agent 许愿池", href: "/wishlist", icon: "wish" },
      { id: "nav-categories", group: "navigate", label: zh ? "分类管理" : "Categories", hint: "/categories", keywords: "categories tags 分类", href: "/categories", icon: "route" },
      ...(account?.role !== "member" && account?.role !== "guest"
        ? [{ id: "nav-env", group: "navigate" as const, label: zh ? "运行环境" : "Environments", hint: "/environments", keywords: "env python cuda wsl 运行环境", href: "/environments", icon: "route" as const }]
        : []),
      { id: "nav-arch", group: "navigate", label: zh ? "网站架构与更新日志" : "Architecture & Changelog", hint: "/architecture", keywords: "architecture changelog standards 架构 日志", href: "/architecture", icon: "route" },
    ];

    const craftActions: PaletteItem[] = [
      {
        id: "action-theme",
        group: "craft",
        label: theme === "dark"
          ? (zh ? "切换外观：日间浅色模式" : "Switch theme: Daylight Light")
          : (zh ? "切换外观：暗哑深色模式" : "Switch theme: Matte Dark"),
        hint: theme === "dark" ? "Light" : "Dark",
        keywords: "theme dark light 主题 深色 浅色",
        action: () => toggleTheme(),
        icon: "theme",
      },
      {
        id: "craft-glass",
        group: "craft",
        label: zh ? "卡片材质：切换 Apple 液态玻璃 / 默认石墨" : "Toggle Card Surface: Liquid Glass / Crisp",
        hint: "Liquid Glass",
        keywords: "glass liquid card frosted 液态玻璃 卡片 磨砂",
        action: () => {
          const cur = readVisualPreferences().cardStyle;
          const next = cur === "liquid-glass" ? "crisp" : "liquid-glass";
          updateVisualPreference({ cardStyle: next });
          toast.success(next === "liquid-glass"
            ? (zh ? "已开启全站 Apple 液态玻璃卡片" : "Enabled Liquid Glass cards")
            : (zh ? "已恢复石墨精密卡片" : "Restored Graphite Crisp cards"));
        },
        icon: "sparkle",
      },
      {
        id: "craft-palette-gemini",
        group: "craft",
        label: zh ? "品牌色板：切换 Gemini 极光蓝紫" : "Accent Palette: Gemini Aurora Blue",
        hint: "Gemini",
        keywords: "palette accent gemini blue 色板 蓝紫",
        action: () => {
          updateVisualPreference({ accentPalette: "gemini" });
          toast.success(zh ? "已切换全站色板：Gemini 极光蓝紫" : "Equipped Gemini Aurora palette");
        },
        icon: "palette",
      },
      {
        id: "craft-palette-linear",
        group: "craft",
        label: zh ? "品牌色板：切换 Linear 精密靛蓝" : "Accent Palette: Linear Precision Indigo",
        hint: "Linear",
        keywords: "palette accent linear indigo 色板 靛蓝",
        action: () => {
          updateVisualPreference({ accentPalette: "linear" });
          toast.success(zh ? "已切换全站色板：Linear 精密靛蓝" : "Equipped Linear Indigo palette");
        },
        icon: "palette",
      },
      {
        id: "craft-palette-ember",
        group: "craft",
        label: zh ? "品牌色板：恢复 TorchCode 火炬暖橙" : "Accent Palette: Torch Ember (Default)",
        hint: "Ember",
        keywords: "palette accent ember orange default 色板 暖橙 默认",
        action: () => {
          updateVisualPreference({ accentPalette: "ember" });
          toast.success(zh ? "已恢复默认火炬暖橙色板" : "Restored Torch Ember palette");
        },
        icon: "palette",
      },
      {
        id: "craft-film-grain",
        group: "craft",
        label: zh ? "氛围质感：切换 Awwwards 胶片微颗粒" : "Toggle Pro Polish: Awwwards Film Grain",
        hint: "Film Grain",
        keywords: "grain film texture polish awwwards 胶片 颗粒 质感",
        action: () => {
          const cur = readVisualPreferences().surfaceTexture;
          const next = cur === "film-grain" ? "clean" : "film-grain";
          updateVisualPreference({ surfaceTexture: next });
          toast.success(next === "film-grain"
            ? (zh ? "已开启全站胶片微颗粒质感" : "Enabled Studio Film Grain")
            : (zh ? "已恢复纯净画布" : "Restored clean canvas"));
        },
        icon: "sparkle",
      },
      {
        id: "craft-celebrate",
        group: "craft",
        label: zh ? "立刻释放一次庆祝特效" : "Fire Celebration Effect Now",
        hint: "FX",
        keywords: "celebration confetti sakura xp 庆祝 礼花 樱花",
        action: () => triggerCelebration(),
        icon: "sparkle",
      },
    ];

    const matchesQuery = (item: PaletteItem) =>
      !q ||
      item.label.toLocaleLowerCase().includes(q) ||
      item.hint.toLocaleLowerCase().includes(q) ||
      (item.keywords || "").toLocaleLowerCase().includes(q);

    const matchingRoutes = routes.filter(matchesQuery);
    const matchingCraft = (q ? craftActions.filter(matchesQuery) : craftActions.slice(0, 3));
    const matchingTasks: PaletteItem[] = (q
      ? tasks.filter((task) =>
          [task.title, task.title_zh, task.title_en, task.search_text].join(" ").toLocaleLowerCase().includes(q)
        )
      : tasks.filter((task) => task.progress.status === "todo" && !task.progress.last_opened_at)
    )
      .slice(0, 8)
      .map((task) => ({
        id: "task-" + task.id,
        group: "problem",
        label: problemTitle(task, locale),
        hint: task.progress.status === "solved" ? (zh ? "已解" : "Solved") : (zh ? "题目" : "Problem"),
        href: `/problems/${encodeURIComponent(task.id)}`,
        icon: "problem",
      }));
    return [...matchingRoutes, ...matchingCraft, ...matchingTasks];
  }, [account?.role, freshSeed, locale, query, tasks, theme, toggleTheme, zh]);

  const activeIndex = items.length ? Math.min(selectedIndex, items.length - 1) : 0;

  function choose(item: PaletteItem | undefined) {
    if (!item) return;
    playSfx("tick");
    onClose();
    if (item.action) item.action();
    else if (item.href) router.push(item.href);
  }

  const groupLabels: Record<PaletteGroup, string> = {
    navigate: zh ? "快速导航" : "Navigate",
    craft: zh ? "即时外观与氛围" : "Instant Studio Craft",
    problem: zh ? "直达题目" : "Problems",
  };

  return (
    <div
      className="command-palette-backdrop"
      data-command-palette="true"
      role="dialog"
      aria-modal="true"
      aria-label={zh ? "全局快速跳转" : "Quick jump palette"}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="command-palette">
        <div className="command-palette-input-row">
          <Search size={17} aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            aria-label={zh ? "搜索题目、页面或外观命令" : "Search problems, pages, or studio commands"}
            placeholder={zh ? "搜索题目、页面，或输入 glass / gemini / 胶片 立即换肤…" : "Jump to any problem, page, or type glass / gemini / grain…"}
            onChange={(event) => { setQuery(event.target.value); setSelectedIndex(0); }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setSelectedIndex((idx) => (items.length ? (idx + 1) % items.length : 0));
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setSelectedIndex((idx) => (items.length ? (idx - 1 + items.length) % items.length : 0));
              } else if (event.key === "Enter") {
                event.preventDefault();
                choose(items[activeIndex]);
              }
            }}
          />
          <kbd>ESC</kbd>
        </div>
        <div className="command-palette-list" role="listbox">
          {items.map((item, idx) => {
            const showGroup = idx === 0 || items[idx - 1].group !== item.group;
            return (
              <div key={item.id}>
                {showGroup && (
                  <div className="command-palette-group-label" aria-hidden="true">
                    {groupLabels[item.group]}
                  </div>
                )}
                <button
                  type="button"
                  role="option"
                  aria-selected={idx === activeIndex}
                  className={`command-palette-item ${idx === activeIndex ? "active" : ""}`}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => choose(item)}
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 9, minWidth: 0 }}>
                    {item.icon === "fresh" ? <Compass size={15} aria-hidden="true" />
                      : item.icon === "home" ? <LayoutDashboard size={15} aria-hidden="true" />
                      : item.icon === "palette" ? <Palette size={15} aria-hidden="true" />
                      : item.icon === "sparkle" ? <Sparkles size={15} aria-hidden="true" />
                      : item.icon === "wish" ? <Wand2 size={15} aria-hidden="true" />
                      : item.icon === "theme" ? (theme === "dark" ? <Sun size={15} aria-hidden="true" /> : <Moon size={15} aria-hidden="true" />)
                      : item.id === "nav-plans" ? <Layers size={15} aria-hidden="true" />
                      : item.id === "nav-documents" ? <Files size={15} aria-hidden="true" />
                      : item.id === "nav-categories" ? <FolderTree size={15} aria-hidden="true" />
                      : item.id === "nav-env" ? <Settings2 size={15} aria-hidden="true" />
                      : <BookOpen size={15} aria-hidden="true" />}
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.label}</span>
                  </span>
                  <small>{item.hint}</small>
                </button>
              </div>
            );
          })}
          {!items.length && <p className="command-palette-empty">{zh ? "没有匹配的题目、页面或外观命令" : "No matching problems, pages, or commands"}</p>}
        </div>
        <div className="command-palette-footer" aria-hidden="true">
          <span><kbd>↑</kbd> <kbd>↓</kbd> {zh ? "选择" : "Navigate"} · <kbd>↵</kbd> {zh ? "执行" : "Run"}</span>
          <span>{zh ? "试试输入 glass · gemini · 胶片" : "Try glass · gemini · grain"}</span>
        </div>
      </div>
    </div>
  );
}

export function CommandPalette() {
  const { locale } = useLanguage();
  const zh = locale === "zh-CN";
  const [open, setOpen] = useState(false);
  const [freshSeed, setFreshSeed] = useState(1);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((current) => {
          const next = !current;
          if (next) setFreshSeed((seed) => (seed * 1664525 + 1013904223) >>> 0);
          return next;
        });
      } else if (event.key === "Escape") {
        setOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <>
      <button
        type="button"
        className="site-quick-jump"
        aria-label={zh ? "快速跳转 (Ctrl+K)" : "Quick jump (Ctrl+K)"}
        title={zh ? "快速跳转 (Ctrl+K)" : "Quick jump (Ctrl+K)"}
        onClick={() => {
          setFreshSeed((seed) => (seed * 1664525 + 1013904223) >>> 0);
          setOpen(true);
        }}
      >
        <Search size={14} aria-hidden="true" />
        <span>{zh ? "跳转" : "Jump"}</span>
        <kbd>⌘K</kbd>
      </button>
      {open && typeof document !== "undefined" && createPortal(
        <CommandPaletteDialog freshSeed={freshSeed} onClose={() => setOpen(false)} />,
        document.body,
      )}
    </>
  );
}
