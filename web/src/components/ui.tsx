"use client";

import { useLanguage } from "@/lib/i18n";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AlertCircle, BookOpen, Check, ChevronDown, FileText, FolderKanban, FolderTree, Languages, LayoutDashboard, Layers, LogOut, Moon, Music, Palette, Settings, Sun, UserRound, Volume1, Volume2, VolumeX, X, Wand2 } from "lucide-react";
import { api, errorMessage, Difficulty } from "@/lib/api";
import { categoryKind, categoryTagClass, findCategories, groupCategoriesByLayer, sortCategoriesByLayer } from "@/lib/categories";
import { ensureGlobalAudioGestures, getAudioPrefs, playSectionSfx, playSfx, sectionKeyForPath, setBgmVolume, setSfxVolume, subscribeAudioPrefs, toggleBgm, toggleSfx, type AudioPrefs } from "@/lib/sound-engine";
import { useAppTheme } from "@/lib/theme";
import {
  readVisualPreferences,
  updateVisualPreference,
  VISUAL_EVENT,
  type AccentPaletteId,
  type CardStyleId,
  type SurfaceTextureId,
  type VisualPreferences,
} from "@/lib/visual-assets";
import { CategorySearch } from "./category-search";
import { AccountAvatar } from "./account-avatar";
import { CommandPalette } from "./command-palette";
import { useLibrary, useLibraryIdentity } from "./library-provider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  PortalContainerContext,
  Slider,
  Tip,
} from "./primitives";

export function SiteHeader() {
  const { t, locale, setLocale } = useLanguage();
  const { theme, toggleTheme } = useAppTheme();
  const pathname = usePathname();
  const router = useRouter();
  const { account, warning } = useLibraryIdentity();
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const [audioPrefs, setAudioPrefs] = useState<AudioPrefs>({ sfx: true, bgm: false, sfxVolume: 0.75, bgmVolume: 0.65 });
  const [visualPrefs, setVisualPrefs] = useState<VisualPreferences>(() => readVisualPreferences());
  const prevSectionRef = useRef<string | null>(null);

  useEffect(() => {
    const syncVisual = () => setVisualPrefs(readVisualPreferences());
    syncVisual();
    window.addEventListener(VISUAL_EVENT, syncVisual);
    return () => window.removeEventListener(VISUAL_EVENT, syncVisual);
  }, []);

  useEffect(() => {
    const currentSection = sectionKeyForPath(pathname);
    if (prevSectionRef.current !== null && prevSectionRef.current !== currentSection) {
      playSectionSfx(pathname);
    }
    prevSectionRef.current = currentSection;
  }, [pathname]);

  useEffect(() => {
    ensureGlobalAudioGestures();
    const syncId = window.setTimeout(() => setAudioPrefs(getAudioPrefs()), 0);
    const unsub = subscribeAudioPrefs(() => setAudioPrefs(getAudioPrefs()));
    return () => {
      window.clearTimeout(syncId);
      unsub();
    };
  }, []);

  async function signOut() {
    setIsSigningOut(true);
    setSignOutError("");
    try {
      await api("/auth/logout", { method: "POST" });
      window.location.replace("/login");
    } catch (failure) {
      setSignOutError(errorMessage(failure));
      setIsSigningOut(false);
    }
  }
  return <>
    <header className="site-header" data-tc-route={pathname}>
      <div className="site-header-inner">
      <Link href="/architecture" className="brand" aria-current={pathname.startsWith("/architecture") ? "page" : undefined} onClick={() => playSectionSfx("/architecture")}><b className="brand-wordmark"><em className="brand-ember">Torch</em>Code</b><span className="brand-sub">{t("网站架构")}</span></Link>
      <nav aria-label={t("主导航")}>
        <Link href="/" prefetch className={pathname === "/" ? "active" : ""} onClick={() => playSectionSfx("/")}><LayoutDashboard size={16} />{t("总览")}</Link>
        <Link href="/problems" prefetch className={pathname.startsWith("/problems") ? "active" : ""} onClick={() => playSectionSfx("/problems")}><BookOpen size={16} />{t("题库")}</Link>
        <Link href="/study-plans" prefetch className={pathname.startsWith("/study-plans") ? "active" : ""} onClick={() => playSectionSfx("/study-plans")}><Layers size={16} />{t("题集")}</Link>
        <Link href="/projects" prefetch className={pathname.startsWith("/projects") ? "active" : ""} onClick={() => playSectionSfx("/projects")}><FolderKanban size={16} />{t("项目库")}</Link>
        <Link href="/documents" prefetch className={pathname === "/documents" ? "active" : ""} onClick={() => playSectionSfx("/documents")}><FileText size={16} />{t("文档")}</Link>
      </nav>
      <div className="site-account-controls">
        <CommandPalette />
        <Tip content={theme === "dark" ? t("切换到日间浅色模式") : t("切换到暗哑深色模式")}>
          <button
            type="button"
            className="header-theme-btn"
            aria-label={theme === "dark" ? t("切换到日间浅色模式") : t("切换到暗哑深色模式")}
            onClick={() => { playSfx("tick"); toggleTheme(); }}
          >
            {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
          </button>
        </Tip>
        <Popover>
          <Tip content={t("快捷外观调色盘")}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="header-craft-btn"
                aria-label={t("快捷外观调色盘")}
              >
                <Palette size={15} />
              </button>
            </PopoverTrigger>
          </Tip>
          <PopoverContent align="end" className="header-craft-popover">
            <div className="header-craft-section">
              <div className="header-craft-label">
                <span>{t("全站品牌色板")}</span>
              </div>
              <div className="header-craft-swatches">
                {([
                  { id: "ember", color: "#e06c38", label: "Torch Ember" },
                  { id: "gemini", color: "#7aa2ff", label: "Gemini Blue" },
                  { id: "claude", color: "#da8860", label: "Claude Terracotta" },
                  { id: "emerald", color: "#34d399", label: "ChatGPT Emerald" },
                  { id: "linear", color: "#8e96ff", label: "Linear Indigo" },
                  { id: "sakura", color: "#fb7185", label: "Sakura Rose" },
                ] as { id: AccentPaletteId; color: string; label: string }[]).map((sw) => (
                  <button
                    key={sw.id}
                    type="button"
                    aria-label={sw.label}
                    title={sw.label}
                    className={`header-craft-swatch${visualPrefs.accentPalette === sw.id ? " is-active" : ""}`}
                    onClick={() => {
                      playSfx("tick");
                      setVisualPrefs(updateVisualPreference({ accentPalette: sw.id }));
                    }}
                  >
                    <i style={{ background: sw.color }} />
                  </button>
                ))}
              </div>
            </div>

            <div className="header-craft-section">
              <div className="header-craft-label">
                <span>{t("卡片材质")}</span>
              </div>
              <div className="header-craft-pills">
                {([
                  { id: "crisp", label: t("石墨精密") },
                  { id: "liquid-glass", label: t("液态玻璃") },
                  { id: "prism", label: t("棱镜微光") },
                  { id: "editorial", label: t("建筑线框") },
                ] as { id: CardStyleId; label: string }[]).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`header-craft-pill${visualPrefs.cardStyle === item.id ? " is-active" : ""}`}
                    onClick={() => {
                      playSfx("tick");
                      setVisualPrefs(updateVisualPreference({ cardStyle: item.id }));
                    }}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="header-craft-section">
              <div className="header-craft-label">
                <span>{t("氛围质感")}</span>
              </div>
              <div className="header-craft-pills">
                {([
                  { id: "clean", label: t("纯净画布") },
                  { id: "film-grain", label: t("胶片颗粒") },
                  { id: "spotlight", label: t("顶部天光") },
                  { id: "dot-grid", label: t("工程点阵") },
                ] as { id: SurfaceTextureId; label: string }[]).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`header-craft-pill${visualPrefs.surfaceTexture === item.id ? " is-active" : ""}`}
                    onClick={() => {
                      playSfx("tick");
                      setVisualPrefs(updateVisualPreference({ surfaceTexture: item.id }));
                    }}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <Link href="/visual-assets" className="header-craft-studio-link" onClick={() => playSfx("tick")}>
              <Palette size={13} />
              <span>{t("打开完整视觉资产工坊 →")}</span>
            </Link>
          </PopoverContent>
        </Popover>
        <Popover>
          <Tip content={t("音量与音效设置")}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className={`header-audio-btn ${audioPrefs.sfx || audioPrefs.bgm ? "is-on" : ""}`}
                aria-label={t("音量与音效设置")}
              >
                {!audioPrefs.sfx || audioPrefs.sfxVolume <= 0
                  ? <VolumeX size={15} />
                  : audioPrefs.sfxVolume < 0.45
                    ? <Volume1 size={15} />
                    : <Volume2 size={15} />}
                {audioPrefs.bgm && <span className="header-audio-bgm-dot" aria-hidden="true" />}
              </button>
            </PopoverTrigger>
          </Tip>
          <PopoverContent align="end" className="header-audio-popover-card">
            <div className="header-audio-row">
              <button
                type="button"
                className={`header-audio-toggle ${audioPrefs.sfx ? "is-on" : ""}`}
                onClick={() => toggleSfx()}
              >
                {audioPrefs.sfx ? <Volume2 size={14} /> : <VolumeX size={14} />}
                <span>{t("交互音效")}</span>
              </button>
              <span className="header-audio-pct">{audioPrefs.sfx ? `${Math.round(audioPrefs.sfxVolume * 100)}%` : t("静音")}</span>
            </div>
            <Slider
              aria-label={t("音效音量")}
              min={0}
              max={100}
              step={5}
              value={[audioPrefs.sfx ? Math.round(audioPrefs.sfxVolume * 100) : 0]}
              onValueChange={([v]) => setSfxVolume(v / 100)}
              onValueCommit={([v]) => { if (v > 0) playSfx("tick"); }}
            />
            <div className="header-audio-divider" />
            <div className="header-audio-row">
              <button
                type="button"
                className={`header-audio-toggle ${audioPrefs.bgm ? "is-on" : ""}`}
                onClick={() => toggleBgm()}
              >
                <Music size={14} />
                <span>{t("背景音乐")}</span>
              </button>
              <span className="header-audio-pct">{audioPrefs.bgm ? `${Math.round(audioPrefs.bgmVolume * 100)}%` : t("已关")}</span>
            </div>
            <Slider
              aria-label={t("背景音乐音量")}
              min={0}
              max={100}
              step={5}
              value={[audioPrefs.bgm ? Math.round(audioPrefs.bgmVolume * 100) : 0]}
              onValueChange={([v]) => setBgmVolume(v / 100)}
            />
          </PopoverContent>
        </Popover>
        <DropdownMenu>
          <Tip content={locale === "zh-CN" ? "语言：中文" : "Language: English"}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="icon-button header-audio-btn header-lang-trigger"
                aria-label={t("切换界面语言")}
                onClick={() => playSfx("tick")}
              >
                <Languages size={15} className="header-lang-icon" aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
          </Tip>
          <DropdownMenuContent align="end" className="header-lang-menu">
            <DropdownMenuItem onSelect={() => { playSfx("tick"); setLocale("zh-CN"); }}>
              <span>中文</span>
              {locale === "zh-CN" && <Check size={14} className="header-lang-check" aria-hidden="true" />}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => { playSfx("tick"); setLocale("en"); }}>
              <span>English</span>
              {locale === "en" && <Check size={14} className="header-lang-check" aria-hidden="true" />}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {account && account.role !== "guest" && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="account-menu-trigger"
                aria-label={t("账号菜单")}
                onClick={() => playSfx("tick")}
              >
                <AccountAvatar revision={account.avatar_revision} size={32} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="account-dropdown-content">
              <DropdownMenuLabel className="account-menu-identity">
                <AccountAvatar revision={account.avatar_revision} size={34} />
                <strong>{account.email}</strong>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => { playSectionSfx("/me"); router.push("/me"); }}>
                <UserRound size={15} /><span>{t("我的")}</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => { playSectionSfx("/categories"); router.push("/categories"); }}>
                <FolderTree size={15} /><span>{t("分类管理")}</span>
              </DropdownMenuItem>
              {account.role !== "member" && (
                <>
                  <DropdownMenuItem onSelect={() => { playSectionSfx("/environments"); router.push("/environments"); }}>
                    <Settings size={15} /><span>{t("运行环境")}</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => { playSectionSfx("/wishlist"); router.push("/wishlist"); }}>
                    <Wand2 size={15} /><span>{t("许愿池")}</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => { playSectionSfx("/visual-assets"); router.push("/visual-assets"); }}>
                    <Palette size={15} /><span>{t("视觉资产")}</span>
                  </DropdownMenuItem>
                </>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem className="is-danger" disabled={isSigningOut} onSelect={() => void signOut()}>
                <LogOut size={15} /><span>{t("退出登录")}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {account?.role === "guest" && <span className="guest-mode-pill">{t("测试用户 · 只读")}</span>}
      </div>
      </div>
    </header>
    {warning && <div className="migration-warning" role="status">{t(warning)}</div>}
    <ErrorNotice message={signOutError} />
  </>;
}

export function Modal({ title, children, onClose, isBusy = false, wide = false, closeOnBackdrop = false, className = "" }: {
  title: string; children: React.ReactNode; onClose: () => void; isBusy?: boolean; wide?: boolean; closeOnBackdrop?: boolean; className?: string;
}) {
  const { t } = useLanguage();
  const reference = useRef<HTMLDialogElement | null>(null);
  const [dialogEl, setDialogEl] = useState<HTMLDialogElement | null>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = reference.current;
    dialog?.showModal();
    playSfx("modalOpen");
    return () => dialog?.close();
  }, []);
  function handleClose() {
    playSfx("modalClose");
    onClose();
  }
  return <dialog
    ref={(node) => {
      reference.current = node;
      setDialogEl(node);
    }}
    aria-labelledby={titleId}
    className={["modal", wide && "modal-wide", className].filter(Boolean).join(" ")}
    onCancel={(event) => { event.preventDefault(); if (!isBusy) handleClose(); }}
    onClick={closeOnBackdrop ? (event) => { if (event.target === event.currentTarget && !isBusy) handleClose(); } : undefined}>
    <PortalContainerContext.Provider value={dialogEl}>
      <div className="modal-content">
        <div className="modal-heading"><h2 id={titleId}>{title}</h2><button className="icon-button" aria-label={t("关闭")} onClick={handleClose} disabled={isBusy}><X size={20} /></button></div>
        {children}
      </div>
    </PortalContainerContext.Provider>
  </dialog>;
}

export function DifficultyBadge({ difficulty }: { difficulty: Difficulty }) {
  const { t } = useLanguage();
  return <span className={`difficulty difficulty-${difficulty.toLowerCase() || "none"}`}>{difficulty || t("未设置")}</span>;
}

export function ErrorNotice({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { t } = useLanguage();
  if (!message) return null;
  return <div className="error-notice" role="alert"><AlertCircle size={17} /><span>{t(message)}</span>{onRetry && <button className="text-button" onClick={onRetry}>{t("重试")}</button>}</div>;
}

export function CategoryPicker({ selected, onChange }: { selected: string[]; onChange: (ids: string[]) => void }) {
  const { t, categoryLabel } = useLanguage();
  const { categories } = useLibrary();
  const [query, setQuery] = useState("");
  const [onlySelected, setOnlySelected] = useState(false);
  const disclosure = useRef<HTMLDetailsElement>(null);
  const trigger = useRef<HTMLElement>(null);
  const selectedIds = new Set(selected);
  const selectedCategories = sortCategoriesByLayer(categories.filter(({ id }) => selectedIds.has(id)));
  const candidates = onlySelected ? selectedCategories : categories;
  const matches = findCategories(candidates, query, categoryLabel);
  const orderedMatches = query.trim() || onlySelected
    ? matches
    : (() => {
        const grouped = groupCategoriesByLayer(matches);
        return [
          ...grouped.domains.flatMap(({ category, children }) => [category, ...children]),
          ...grouped.orphanTopics,
          ...grouped.tracks,
        ];
      })();

  if (!categories.length) return <p className="muted">{t("还没有分类，可以先新增一个。")}</p>;
  return (
    <div className="category-picker">
      <details ref={disclosure} onKeyDown={(event) => {
        if (event.key !== "Escape" || !disclosure.current?.open || event.nativeEvent.isComposing) return;
        event.preventDefault();
        disclosure.current.open = false;
        trigger.current?.focus();
      }}>
        <summary ref={trigger} className="field category-picker-trigger">
          {selectedCategories.length ? t("已选 {0} 个分类", selectedCategories.length) : t("选择分类")}
          <ChevronDown size={15} aria-hidden="true" />
        </summary>
        <div className="category-picker-panel">
          <div className="category-picker-toolbar">
            <CategorySearch query={query} onChange={setQuery} />
            <label className="category-choice">
              <input type="checkbox" checked={onlySelected} onChange={(event) => setOnlySelected(event.target.checked)} />
              {t("仅看已选")} ({selected.length})
            </label>
          </div>
          <div className="category-options">
            {orderedMatches.map((category) => {
              const isSelected = selectedIds.has(category.id);
              const kind = categoryKind(category);
              const isChild = Boolean(category.parent_id);
              return (
                <label key={category.id} className={`category-choice category-choice-${kind} ${isChild ? "is-child" : ""} ${isSelected ? "selected" : ""}`}>
                  <input type="checkbox" checked={isSelected} onChange={() => onChange(isSelected
                    ? selected.filter((id) => id !== category.id) : [...selected, category.id])} />
                  <span>{kind === "topic" ? `# ${categoryLabel(category)}` : categoryLabel(category)}</span>
                </label>
              );
            })}
            {!orderedMatches.length && <p className="category-no-results muted" role="status">
              {t(onlySelected && !selected.length ? "尚未选择分类" : "没有匹配的分类")}
            </p>}
          </div>
        </div>
      </details>
      {!!selectedCategories.length && (
        <div className="category-selection-summary">
          {selectedCategories.map((category) => <span key={category.id} className={categoryTagClass(category)}>{categoryLabel(category)}</span>)}
        </div>
      )}
    </div>
  );
}
