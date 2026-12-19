"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { BookOpen, Compass, Files, FolderTree, Layers, Moon, Search, Settings2, Sun } from "lucide-react";
import { problemTitle } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import { pickFreshProblem } from "@/lib/random-problem";
import { useAppTheme } from "@/lib/theme";
import { useLibrary } from "./library-provider";

type PaletteItem = {
  id: string;
  label: string;
  hint: string;
  href?: string;
  action?: () => void;
  icon: "route" | "problem" | "fresh" | "theme";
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
        label: zh ? `发现一个新主题：${problemTitle(fresh, locale)}` : `Discover fresh: ${problemTitle(fresh, locale)}`,
        hint: zh ? "新内容" : "Fresh",
        href: `/problems/${encodeURIComponent(fresh.id)}`,
        icon: "fresh" as const,
      }] : []),
      { id: "nav-problems", label: zh ? "题库" : "Problems", hint: "/problems", href: "/problems", icon: "route" },
      { id: "nav-plans", label: zh ? "题集" : "Study Plans", hint: "/study-plans", href: "/study-plans", icon: "route" },
      { id: "nav-projects", label: zh ? "项目库" : "Projects", hint: "/projects", href: "/projects", icon: "route" },
      { id: "nav-documents", label: zh ? "文档阅读" : "Documents", hint: "/documents", href: "/documents", icon: "route" },
    { id: "nav-wishlist", label: zh ? "许愿池" : "Wish Pool", hint: "/wishlist", href: "/wishlist", icon: "route" },
      { id: "nav-categories", label: zh ? "分类管理" : "Categories", hint: "/categories", href: "/categories", icon: "route" },
      ...(account?.role !== "member" && account?.role !== "guest"
        ? [{ id: "nav-env", label: zh ? "运行环境" : "Environments", hint: "/environments", href: "/environments", icon: "route" as const }]
        : []),
      {
        id: "action-theme",
        label: theme === "dark"
          ? (zh ? "切换外观：Harborline 冰蓝浅色" : "Switch theme: Harborline Ice Light")
          : (zh ? "切换外观：Haulix 暗哑深色" : "Switch theme: Haulix Matte Dark"),
        hint: theme === "dark" ? "Light" : "Dark",
        action: () => toggleTheme(),
        icon: "theme",
      },
      { id: "nav-standards", label: zh ? "标准登记册与实时算分" : "Standards & Live Scorecard", hint: "/architecture/standards", href: "/architecture/standards", icon: "route" },
    ];
    const matchingRoutes = q
      ? routes.filter((item) => item.label.toLocaleLowerCase().includes(q) || item.hint.toLocaleLowerCase().includes(q))
      : routes;
    const matchingTasks: PaletteItem[] = (q
      ? tasks.filter((task) =>
          [task.title, task.title_zh, task.title_en, task.search_text].join(" ").toLocaleLowerCase().includes(q)
        )
      : tasks.filter((task) => task.progress.status === "todo" && !task.progress.last_opened_at)
    )
      .slice(0, 8)
      .map((task) => ({
        id: "task-" + task.id,
        label: problemTitle(task, locale),
        hint: task.progress.status === "solved" ? (zh ? "已解" : "Solved") : (zh ? "题目" : "Problem"),
        href: `/problems/${encodeURIComponent(task.id)}`,
        icon: "problem",
      }));
    return [...matchingRoutes, ...matchingTasks];
  }, [account?.role, freshSeed, locale, query, tasks, theme, toggleTheme, zh]);

  const activeIndex = items.length ? Math.min(selectedIndex, items.length - 1) : 0;

  function choose(item: PaletteItem | undefined) {
    if (!item) return;
    onClose();
    if (item.action) item.action();
    else if (item.href) router.push(item.href);
  }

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
            aria-label={zh ? "搜索题目或页面" : "Search problems or pages"}
            placeholder={zh ? "搜索任意题目、题集、文档或页面…" : "Jump to any problem, plan, doc, or page…"}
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
          {items.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={idx === activeIndex}
              className={`command-palette-item ${idx === activeIndex ? "active" : ""}`}
              onMouseEnter={() => setSelectedIndex(idx)}
              onClick={() => choose(item)}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 9, minWidth: 0 }}>
                {item.icon === "fresh" ? <Compass size={15} aria-hidden="true" />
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
          ))}
          {!items.length && <p className="command-palette-empty">{zh ? "没有匹配的题目或页面" : "No matching problems or pages"}</p>}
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
