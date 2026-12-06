"use client";

import { useLanguage } from "@/lib/i18n";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AlertCircle, BookOpen, ChevronDown, Files, FolderKanban, FolderTree, Layers, LogOut, Music, Newspaper, Orbit, Settings2, Sparkles, UserRound, Volume2, VolumeX, X } from "lucide-react";
import { api, errorMessage, Difficulty } from "@/lib/api";
import { categoryKind, categoryTagClass, findCategories, groupCategoriesByLayer, sortCategoriesByLayer } from "@/lib/categories";
import { ensureGlobalAudioGestures, getAudioPrefs, playSectionSfx, playSfx, sectionKeyForPath, subscribeAudioPrefs, toggleBgm, toggleSfx } from "@/lib/sound-engine";
import { CategorySearch } from "./category-search";
import { AccountAvatar } from "./account-avatar";
import { CommandPalette } from "./command-palette";
import { useLibrary, useLibraryIdentity } from "./library-provider";

export function SiteHeader() {
  const { t, locale, setLocale } = useLanguage();
  const pathname = usePathname();
  const { account, warning } = useLibraryIdentity();
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const [cardsBadge, setCardsBadge] = useState(0);
  const [audioPrefs, setAudioPrefs] = useState<{ sfx: boolean; bgm: boolean }>({ sfx: true, bgm: false });
  const accountMenu = useRef<HTMLDetailsElement>(null);
  const prevSectionRef = useRef<string | null>(null);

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

  useEffect(() => {
    let active = true;
    async function refreshBadge() {
      try {
        const res = await api<{ unclaimed_count: number }>("/cards/badge");
        if (active) setCardsBadge(res.unclaimed_count || 0);
      } catch {
        // Ignore silent badge lookup errors
      }
    }
    const kickoff = window.setTimeout(() => void refreshBadge(), 1200);
    const interval = window.setInterval(() => void refreshBadge(), 5 * 60 * 1000);
    return () => {
      active = false;
      window.clearTimeout(kickoff);
      window.clearInterval(interval);
    };
  }, [pathname]);

  useEffect(() => {
    function closeOutside(event: PointerEvent) {
      if (event.target instanceof Node && !accountMenu.current?.contains(event.target) && accountMenu.current) {
        accountMenu.current.open = false;
      }
    }
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, []);

  function closeAccountMenu() {
    if (accountMenu.current) accountMenu.current.open = false;
  }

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
    <header className="site-header">
      <Link href="/architecture" className="brand" aria-current={pathname.startsWith("/architecture") ? "page" : undefined} onClick={() => playSectionSfx("/architecture")}>TorchCode<span>{t("网站架构")}</span></Link>
      <nav aria-label={t("主导航")}>
        <Link href="/problems" prefetch className={pathname.startsWith("/problems") ? "active" : ""} onClick={() => playSectionSfx("/problems")}><BookOpen size={16} />{t("题库")}</Link>
        <Link href="/universe" prefetch className={pathname.startsWith("/universe") ? "active" : ""} onClick={() => playSectionSfx("/universe")}><Orbit size={16} />{locale === "zh-CN" ? "题目宇宙" : "Universe"}</Link>
        <Link href="/study-plans" className={pathname.startsWith("/study-plans") ? "active" : ""} onClick={() => playSectionSfx("/study-plans")}><Layers size={16} />{t("题集")}</Link>
        <Link href="/projects" prefetch className={pathname.startsWith("/projects") ? "active" : ""} onClick={() => playSectionSfx("/projects")}><FolderKanban size={16} />{t("项目库")}</Link>
        <Link href="/daily" className={pathname.startsWith("/daily") ? "active" : ""} onClick={() => playSectionSfx("/daily")}><Newspaper size={16} />{t("每日见闻")}</Link>
        <Link href="/cards" className={`nav-cards-link ${pathname.startsWith("/cards") ? "active" : ""}`} onClick={() => playSectionSfx("/cards")}>
          <Sparkles size={16} />{t("图鉴")}{cardsBadge > 0 && !pathname.startsWith("/cards") && <span className="nav-cards-dot" aria-hidden="true" />}
        </Link>
        <Link href="/documents" prefetch className={pathname === "/documents" ? "active" : ""} onClick={() => playSectionSfx("/documents")}><Files size={16} />{t("文档")}</Link>
      </nav>
      <div className="site-account-controls">
        <CommandPalette />
        <button
          type="button"
          className={`header-audio-btn ${audioPrefs.bgm ? "is-on" : ""}`}
          title={audioPrefs.bgm ? t("关闭背景音乐") : t("开启背景音乐")}
          aria-label={audioPrefs.bgm ? t("关闭背景音乐") : t("开启背景音乐")}
          onClick={() => toggleBgm()}
        >
          <Music size={15} />
        </button>
        <button
          type="button"
          className={`header-audio-btn ${audioPrefs.sfx ? "is-on" : ""}`}
          title={audioPrefs.sfx ? t("关闭音效") : t("开启音效")}
          aria-label={audioPrefs.sfx ? t("关闭音效") : t("开启音效")}
          onClick={() => toggleSfx()}
        >
          {audioPrefs.sfx ? <Volume2 size={15} /> : <VolumeX size={15} />}
        </button>
        <label className="language-picker"><span className="visually-hidden">{t("切换界面语言")}</span><select aria-label={t("切换界面语言")} value={locale} onChange={(event) => { playSfx("tick"); setLocale(event.target.value as "en" | "zh-CN"); }}><option value="zh-CN">中文</option><option value="en">English</option></select></label>
        {account && account.role !== "guest" && <details className="account-menu" ref={accountMenu} onKeyDown={(event) => {
          if (event.key !== "Escape" || !accountMenu.current?.open) return;
          closeAccountMenu();
          accountMenu.current.querySelector("summary")?.focus();
        }}>
          <summary aria-label={t("账号菜单")} onClick={() => playSfx("tick")}><AccountAvatar revision={account.avatar_revision} size={34} /></summary>
          <div className="account-menu-panel">
            <div className="account-menu-identity"><AccountAvatar revision={account.avatar_revision} size={38} /><strong>{account.email}</strong></div>
            <Link href="/me" prefetch onClick={() => { playSectionSfx("/me"); closeAccountMenu(); }}><UserRound size={16} />{t("我的")}</Link>
            <Link href="/categories" prefetch onClick={() => { playSectionSfx("/categories"); closeAccountMenu(); }}><FolderTree size={16} />{t("分类管理")}</Link>
            {account.role !== "member" && <Link href="/environments" onClick={() => { playSectionSfx("/environments"); closeAccountMenu(); }}><Settings2 size={16} />{t("运行环境")}</Link>}
            <button type="button" disabled={isSigningOut} onClick={() => void signOut()}><LogOut size={16} />{t("退出登录")}</button>
          </div>
        </details>}
        {account?.role === "guest" && <span className="guest-mode-pill">{t("测试用户 · 只读")}</span>}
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
  const reference = useRef<HTMLDialogElement>(null);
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
  return <dialog ref={reference} aria-labelledby={titleId} className={["modal", wide && "modal-wide", className].filter(Boolean).join(" ")}
    onCancel={(event) => { event.preventDefault(); if (!isBusy) handleClose(); }}
    onClick={closeOnBackdrop ? (event) => { if (event.target === event.currentTarget && !isBusy) handleClose(); } : undefined}>
    <div className="modal-content">
      <div className="modal-heading"><h2 id={titleId}>{title}</h2><button className="icon-button" aria-label={t("关闭")} onClick={handleClose} disabled={isBusy}><X size={20} /></button></div>
      {children}
    </div>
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
