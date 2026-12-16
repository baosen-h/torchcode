"use client";

import { useLanguage } from "@/lib/i18n";

import { ChangeEvent, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowDownToLine, ArrowUpFromLine, Check, ChevronDown, ChevronRight, Circle, Clock3, ExternalLink, FolderTree, Plus, Search, Sparkles, Type, X } from "lucide-react";
import { api, type Category, clearTaskCache, COMPLETION_LABELS, errorMessage, type Library, problemTitle, STATUS_LABELS, Task, TaskDetails } from "@/lib/api";
import { categoryKind, categoryTagClass, countCategoryProblems, findCategories, groupCategoriesByLayer, matchingCategoryIds, sortCategoriesByLayer } from "@/lib/categories";
import { runOptimisticMutation } from "@/lib/optimistic-sync";
import { searchOffMainThread } from "@/lib/search-worker";
import { CategorySearch } from "./category-search";
import { useLibrary } from "./library-provider";
import { ListPagination } from "./list-pagination";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./primitives";
import { DifficultyBadge, ErrorNotice } from "./ui";
import { CapsuleTabs, StatusMetricPill } from "./ui/haulix-widgets";
import type { ProblemImportReport } from "./problem-import";
import type { BackupPayload, BackupRestoreResult } from "./backup-dialogs";
import { DialogLoading, LoadingState } from "./loading-state";
import { RandomProblem } from "./random-problem";

const TaskForm = dynamic(() => import("./task-form").then((module) => module.TaskForm), { loading: DialogLoading });
const ProblemImport = dynamic(() => import("./problem-import").then((module) => module.ProblemImport), { loading: DialogLoading });
const ProblemAgent = dynamic(() => import("./problem-agent").then((module) => module.ProblemAgent), { loading: DialogLoading });
const ProblemTitleAgent = dynamic(() => import("./problem-title-agent").then((module) => module.ProblemTitleAgent), { loading: DialogLoading });
const ProblemCategoryAgent = dynamic(() => import("./problem-category-agent").then((module) => module.ProblemCategoryAgent), { loading: DialogLoading });
const BackupExportModal = dynamic(() => import("./backup-dialogs").then((module) => module.BackupExportModal), { loading: DialogLoading });
const BackupRestoreModal = dynamic(() => import("./backup-dialogs").then((module) => module.BackupRestoreModal), { loading: DialogLoading });

const SCROLL_KEY = "torchcode_library_scroll";
const MAX_BACKUP_SIZE = 100 * 1024 * 1024;
const PROBLEMS_PER_PAGE = 15;

function problemListPath(parameters: URLSearchParams) {
  return parameters.size ? `/problems?${parameters}` : "/problems";
}

function sourceHost(url: string) {
  return URL.canParse(url) ? new URL(url).hostname : url;
}

function formatCompactTime(iso: string | null | undefined, locale: string): { short: string; full: string } | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const full = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (isToday) {
    const prefix = locale === "en" ? "Today " : "今天 ";
    return { short: `${prefix}${pad(date.getHours())}:${pad(date.getMinutes())}`, full };
  }
  if (date.getFullYear() === now.getFullYear()) return { short: `${date.getMonth() + 1}/${date.getDate()}`, full };
  return { short: `${String(date.getFullYear()).slice(-2)}/${date.getMonth() + 1}/${date.getDate()}`, full };
}

export function ProblemLibrary({ initialLibrary = null }: { initialLibrary?: Library | null }) {
  const { t, locale, categoryLabel } = useLanguage();
  const { account, tasks: liveTasks, categories: liveCategories, study_plans: liveStudyPlans, isLoading: libraryLoading, error: libraryError, refresh, ensureSearchView, seedLibrary, updateTaskProgress } = useLibrary();
  useEffect(() => {
    if (initialLibrary) seedLibrary(initialLibrary);
  }, [initialLibrary, seedLibrary]);
  const tasks = useMemo(
    () => (liveTasks.length || !libraryLoading ? liveTasks : (initialLibrary?.tasks ?? [])),
    [liveTasks, libraryLoading, initialLibrary],
  );
  const categories = useMemo(
    () => (liveCategories.length || !libraryLoading ? liveCategories : (initialLibrary?.categories ?? [])),
    [liveCategories, libraryLoading, initialLibrary],
  );
  const studyPlans = useMemo(
    () => (liveStudyPlans?.length || !libraryLoading ? (liveStudyPlans ?? []) : (initialLibrary?.study_plans ?? [])),
    [liveStudyPlans, libraryLoading, initialLibrary],
  );
  const isLoading = libraryLoading && !tasks.length;
  const isGuest = account?.role === "guest";
  const searchParams = useSearchParams();
  const router = useRouter();
  const [isCreating, setIsCreating] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [isAgentOpen, setIsAgentOpen] = useState(false);
  const [isTitleAgentOpen, setIsTitleAgentOpen] = useState(false);
  const [isCategoryAgentOpen, setIsCategoryAgentOpen] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busyId, setBusyId] = useState("");
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [backup, setBackup] = useState<BackupPayload | null>(null);
  const [categoryQuery, setCategoryQuery] = useState("");
  const [showCategories, setShowCategories] = useState(false);
  const [domainExpanded, setDomainExpanded] = useState<Record<string, boolean>>({});
  const fileInput = useRef<HTMLInputElement>(null);
  const scrollContainer = useRef<HTMLElement>(null);
  const problemPanel = useRef<HTMLElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const didRestoreScroll = useRef(false);
  const urlQuery = searchParams.get("q") || "";
  const [localQuery, setLocalQuery] = useState<string | null>(null);
  const query = localQuery ?? urlQuery;
  const searchTerm = useDeferredValue(query.trim().toLocaleLowerCase());
  useEffect(() => {
    if (query.trim()) void ensureSearchView().catch(() => undefined);
  }, [query, ensureSearchView]);
  // Preserve any keystrokes typed into the SSR search input before React hydration completed
  useEffect(() => {
    const domVal = searchInputRef.current?.value || "";
    if (!domVal || domVal === urlQuery) return;
    const frame = window.requestAnimationFrame(() => {
      setLocalQuery(domVal);
      void ensureSearchView().catch(() => undefined);
      const next = new URLSearchParams(window.location.search);
      next.set("q", domVal);
      next.delete("page");
      window.history.replaceState(null, "", problemListPath(next));
    });
    return () => window.cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const urlCategoryId = searchParams.get("category") || "";
  const urlSource = searchParams.get("source") || "";
  const urlDifficulty = searchParams.get("difficulty") || "";
  const urlStatus = searchParams.get("status") || "";
  const urlSort = searchParams.get("sort") || "default";
  const [pendingFilters, setPendingFilters] = useState<Partial<Record<"category" | "source" | "difficulty" | "status" | "sort", string>>>({});
  const categoryId = pendingFilters.category ?? urlCategoryId;
  const source = pendingFilters.source ?? urlSource;
  const difficulty = pendingFilters.difficulty ?? urlDifficulty;
  const status = pendingFilters.status ?? urlStatus;
  const sort = pendingFilters.sort ?? urlSort;
  const requestedPage = Number(searchParams.get("page"));
  const returnPath = problemListPath(new URLSearchParams(searchParams));

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setPendingFilters({}));
    return () => window.cancelAnimationFrame(frame);
  }, [urlCategoryId, urlSource, urlDifficulty, urlStatus, urlSort]);

  useEffect(() => {
    if (isLoading || didRestoreScroll.current) return;
    didRestoreScroll.current = true;
    try {
      const saved = JSON.parse(sessionStorage.getItem(SCROLL_KEY) || "null");
      if (saved?.path === returnPath && scrollContainer.current) scrollContainer.current.scrollTop = saved.top;
    } catch { /* The library works when browser storage is unavailable. */ }
  }, [isLoading, returnPath]);

  function filter(key: string, value: string) {
    if (key === "category" || key === "source" || key === "difficulty" || key === "status" || key === "sort") {
      setPendingFilters((prev) => ({ ...prev, [key]: value }));
    }
    if (key === "category") setShowCategories(false);
    const next = new URLSearchParams(window.location.search);
    if (value) next.set(key, value);
    if (!value) next.delete(key);
    next.delete("page");
    window.history.replaceState(null, "", problemListPath(next));
  }

  function turnPage(page: number) {
    const next = new URLSearchParams(searchParams);
    if (page > 1) next.set("page", String(page));
    if (page === 1) next.delete("page");
    window.history.pushState(null, "", problemListPath(next));
    problemPanel.current?.focus({ preventScroll: true });
    scrollContainer.current?.scrollTo({ top: 0 });
  }

  function rememberPosition() {
    try { sessionStorage.setItem(SCROLL_KEY, JSON.stringify({ path: returnPath, top: scrollContainer.current?.scrollTop || 0 })); }
    catch { /* Scroll restoration is optional. */ }
  }

  async function toggleSolved(task: Task) {
    if (busyId === task.id) return;
    setBusyId(task.id);
    setError("");
    const previousProgress = task.progress;
    const nextStatus = previousProgress.status === "solved" ? "todo" : "solved";
    try {
      await runOptimisticMutation({
        key: `task-status:${task.id}`,
        applyOptimistic: () => {
          updateTaskProgress(task.id, {
            ...previousProgress,
            status: nextStatus,
            solved_at: nextStatus === "solved" ? new Date().toISOString() : null,
            completion_source: nextStatus === "solved" ? "manual" : null,
          });
        },
        rollback: () => {
          updateTaskProgress(task.id, previousProgress);
        },
        commit: () =>
          api<Task["progress"]>(`/tasks/${task.id}/progress`, {
            method: "PATCH",
            body: JSON.stringify({ status: nextStatus }),
          }),
        onSuccess: (progress) => updateTaskProgress(task.id, progress),
        successMessage: nextStatus === "solved" ? t("已标记为已解决") : t("已更新题目状态"),
        errorMessagePrefix: t("状态同步失败"),
        retryLabel: t("重试"),
      });
    } finally {
      setBusyId("");
    }
  }

  async function selectBackup(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError("");
    try {
      if (file.size > MAX_BACKUP_SIZE) throw new Error(t("备份文件不能超过 100 MB。"));
      const data = JSON.parse(await file.text());
      if (data?.version !== 1 || !Array.isArray(data.custom_tasks) || !Array.isArray(data.categories)) throw new Error(t("请选择有效的 TorchCode 备份文件。"));
      setBackup(data as BackupPayload);
    } catch (error) { setError(errorMessage(error)); }
  }

  async function finishRestoreBackup(result: BackupRestoreResult, restoredTaskIds: string[]) {
    for (const taskId of restoredTaskIds) clearTaskCache(taskId);
    setBackup(null);
    await refresh();
    if ((result.replaced ?? 0) > 0 || (result.skipped ?? 0) > 0) {
      setMessage(t(
        "导入完成：新增 {0} 题、替换 {1} 题、跳过 {2} 题，{3} 个分类，{4} 条学习记录。",
        result.added ?? 0,
        result.replaced ?? 0,
        result.skipped ?? 0,
        result.categories,
        result.progress,
      ));
      return;
    }
    setMessage(t("导入完成：{0} 个自建问题、{1} 个分类、{2} 条学习记录。", result.tasks, result.categories, result.progress));
  }

  function openCreatedTask(task: TaskDetails) {
    setIsCreating(false);
    rememberPosition();
    router.push(`/problems/${task.id}?returnTo=${encodeURIComponent(returnPath)}`);
  }

  function finishProblemImport(result: ProblemImportReport) {
    setIsImporting(false);
    const replacedCount = result.replaced ?? 0;
    setMessage(
      replacedCount > 0
        ? t("已新增 {0} 道题，替换 {1} 道，跳过 {2} 道。", result.added, replacedCount, result.skipped)
        : t("已导入 {0} 道题，跳过 {1} 道。", result.added, result.skipped),
    );
    if (result.added || replacedCount) {
      for (const problem of result.problems) {
        if (problem.status === "replaced") clearTaskCache(problem.id);
      }
      setLocalQuery(null);
      if (searchInputRef.current) searchInputRef.current.value = "";
      window.history.replaceState(null, "", "/problems?source=custom");
      scrollContainer.current?.scrollTo({ top: 0 });
    }
    if (result.added || replacedCount || result.study_plan?.added) void refresh().catch(() => undefined);
  }

  const courseTaskIds = useMemo(() => {
    const course = studyPlans.find((plan) => plan.id === "torchcode-from-zero");
    return new Set((course?.items ?? []).map((item) => item.task_id));
  }, [studyPlans]);
  const mlTasks = useMemo(
    () => (courseTaskIds.size ? tasks.filter((task) => !courseTaskIds.has(task.id)) : tasks),
    [tasks, courseTaskIds],
  );
  const categoryById = useMemo(() => new Map(categories.map((category) => [category.id, category])), [categories]);
  const activeCategoryIds = useMemo(
    () => (categoryId && categoryId !== "uncategorized" ? matchingCategoryIds(categories, categoryId) : null),
    [categories, categoryId],
  );
  const searchableTasks = useMemo(() => tasks.map((task) => ({
    task, text: [task.title, task.title_zh, task.title_en, task.search_text].join("\n").toLocaleLowerCase(),
  })), [tasks]);
  const [workerMatchIds, setWorkerMatchIds] = useState<Set<string> | null>(null);
  useEffect(() => {
    if (!searchTerm || searchableTasks.length < 180) {
      const frame = window.requestAnimationFrame(() => setWorkerMatchIds(null));
      return () => window.cancelAnimationFrame(frame);
    }
    let cancelled = false;
    void searchOffMainThread(
      searchableTasks.map(({ task, text }) => ({ id: task.id, haystack: text })),
      searchTerm,
    ).then((ids) => {
      if (!cancelled) setWorkerMatchIds(new Set(ids));
    });
    return () => { cancelled = true; };
  }, [searchableTasks, searchTerm]);
  const filteredTasks = useMemo(() => searchableTasks.filter(({ task, text }) => {
    const isCourse = courseTaskIds.has(task.id);
    // Isolate auto-synced website build course exercises from the default ML problem list unless explicitly requested or searched.
    const matchesSource =
      source === "course"
        ? isCourse
        : source === "builtin"
          ? task.source === "builtin"
          : source === "custom"
            ? task.source === "custom" && !isCourse
            : Boolean(searchTerm || categoryId) || !isCourse;
    const matchesCategory = !categoryId || (
      categoryId === "uncategorized"
        ? !task.category_ids.length
        : task.category_ids.some((id) => activeCategoryIds?.has(id))
    );
    const matchesQuery = workerMatchIds ? workerMatchIds.has(task.id) : text.includes(searchTerm);
    return matchesCategory && matchesQuery && matchesSource
      && (!difficulty || (difficulty === "unset" ? !task.difficulty : task.difficulty === difficulty))
      && (!status || (status === "unexplored" ? (task.progress.status === "todo" && !task.progress.last_opened_at) : task.progress.status === status));
  }).map(({ task }) => task).sort((first, second) => {
    if (sort === "title") return problemTitle(first, locale).localeCompare(problemTitle(second, locale), locale);
    if (sort === "opened") return (second.progress.last_opened_at || "").localeCompare(first.progress.last_opened_at || "");
    if (sort === "recent") return (second.progress.updated_at || second.updated_at || "").localeCompare(first.progress.updated_at || first.updated_at || "");
    if (first.source !== second.source) return first.source === "custom" ? -1 : 1;
    if (first.source === "custom") return second.created_at.localeCompare(first.created_at);
    return ({ "": 3, Easy: 0, Medium: 1, Hard: 2 }[first.difficulty] - { "": 3, Easy: 0, Medium: 1, Hard: 2 }[second.difficulty]) || first.title.localeCompare(second.title);
  }), [searchableTasks, workerMatchIds, courseTaskIds, searchTerm, categoryId, activeCategoryIds, source, difficulty, status, sort, locale]);
  const hasFilters = Boolean(query || categoryId || source || difficulty || status);
  const hideRandom = Boolean(query || categoryId || difficulty || status);
  const randomPool = useMemo(() => {
    if (source === "builtin") return mlTasks.filter((task) => task.source === "builtin");
    if (source === "custom") return mlTasks.filter((task) => task.source === "custom");
    if (source === "course") return tasks.filter((task) => courseTaskIds.has(task.id));
    return mlTasks;
  }, [source, mlTasks, tasks, courseTaskIds]);
  const pageCount = Math.max(1, Math.ceil(filteredTasks.length / PROBLEMS_PER_PAGE));
  const currentPage = Number.isSafeInteger(requestedPage) ? Math.min(pageCount, Math.max(1, requestedPage)) : 1;
  const firstTaskIndex = (currentPage - 1) * PROBLEMS_PER_PAGE;
  const pageTasks = filteredTasks.slice(firstTaskIndex, firstTaskIndex + PROBLEMS_PER_PAGE);
  const { builtinCount, personalCustomCount, courseCount, uncategorizedCount, solvedMlCount, attemptedMlCount } = useMemo(() => {
    let builtin = 0;
    let personalCustom = 0;
    let course = 0;
    let uncategorized = 0;
    let solvedMl = 0;
    let attemptedMl = 0;
    for (const task of tasks) {
      const isCourse = courseTaskIds.has(task.id);
      if (isCourse) course++;
      else {
        if (task.source === "custom") personalCustom++;
        else builtin++;
        if (task.progress.status === "solved") solvedMl++;
        else if (task.progress.status === "attempted") attemptedMl++;
      }
      if (!task.category_ids.length) uncategorized++;
    }
    return {
      builtinCount: builtin,
      personalCustomCount: personalCustom,
      courseCount: course,
      uncategorizedCount: uncategorized,
      solvedMlCount: solvedMl,
      attemptedMlCount: attemptedMl,
    };
  }, [tasks, courseTaskIds]);
  const selectedCategory = categoryById.get(categoryId);
  const activeDomainId = selectedCategory
    ? (selectedCategory.parent_id && categoryById.has(selectedCategory.parent_id) ? selectedCategory.parent_id : selectedCategory.id)
    : "";
  const groupedCategories = useMemo(() => groupCategoriesByLayer(categories), [categories]);
  const activeDomainGroup = useMemo(
    () => groupedCategories.domains.find(({ category }) => category.id === activeDomainId) ?? null,
    [groupedCategories, activeDomainId],
  );
  const matchingCategories = useMemo(
    () => (categoryQuery.trim() ? findCategories(categories, categoryQuery, categoryLabel) : []),
    [categories, categoryQuery, categoryLabel],
  );
  const categoryCounts = useMemo(() => countCategoryProblems(tasks, categories), [tasks, categories]);

  function toggleDomainExpanded(domainId: string, currentlyExpanded: boolean) {
    setDomainExpanded((previous) => ({
      ...previous,
      [domainId]: !currentlyExpanded,
    }));
  }

  return <main className="library-scroll" ref={scrollContainer}>
    <div className="library-content">
      <div className="page-heading"><h1>{t("题库")}</h1>
        <div className="library-heading-actions">
          {!isGuest && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className="button">
                  <Sparkles size={15} />{locale === "zh-CN" ? "AI 与导入" : "AI & Import"}
                  {account?.role !== "member" && uncategorizedCount > 0 && <span className="library-tools-badge">{uncategorizedCount}</span>}
                  <ChevronDown size={14} />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {account?.role !== "member" && (
                  <>
                    <DropdownMenuItem onSelect={() => setIsCategoryAgentOpen(true)}>
                      <FolderTree size={14} /><span>{locale === "zh-CN" ? "AI 自动归类" : "AI categorize"}{uncategorizedCount > 0 ? ` (${uncategorizedCount})` : ""}</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setIsTitleAgentOpen(true)}>
                      <Type size={14} /><span>{t("AI 整理题目标题")}</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setIsAgentOpen(true)}>
                      <Sparkles size={14} /><span>{t("出题助手与 MCP")}</span>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                  </>
                )}
                <DropdownMenuItem onSelect={() => setIsImporting(true)}>
                  <ArrowUpFromLine size={14} /><span>{t("批量导入题目")}</span>
                </DropdownMenuItem>
                <DropdownMenuItem disabled={!tasks.length} onSelect={() => setIsExportOpen(true)}>
                  <ArrowDownToLine size={14} /><span>{t("导出备份")}</span>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => fileInput.current?.click()}>
                  <ArrowUpFromLine size={14} /><span>{t("导入备份")}</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {!isGuest && <button className="button button-primary" disabled={isLoading || !!libraryError} onClick={() => setIsCreating(true)}><Plus size={18} />{t("新增问题")}</button>}
          {!isGuest && <input ref={fileInput} type="file" accept="application/json,.json" className="visually-hidden" aria-label={t("选择备份文件")} onChange={(event) => void selectBackup(event)} />}
        </div></div>
      <ErrorNotice message={error || libraryError} onRetry={() => void refresh().catch(() => undefined)} />
      {!isLoading && !libraryError && randomPool.length > 0 && <RandomProblem tasks={randomPool} categories={categories} isHidden={hideRandom} />}
      {message && <div className="success-notice" role="status"><Check size={16} />{t(message)}<button className="icon-button" aria-label={t("关闭提示")} onClick={() => setMessage("")}><X size={15} /></button></div>}
      <div className="library-grid">
        <aside className={`category-sidebar ${showCategories ? "category-sidebar-open" : ""}`} aria-label={t("主题分类")}>
          <button className="button category-mobile-toggle" type="button" aria-controls="library-category-controls" aria-expanded={showCategories} onClick={() => setShowCategories(!showCategories)}>
            <FolderTree size={16} />{selectedCategory ? categoryLabel(selectedCategory) : categoryId === "uncategorized" ? t("未分类") : t("全部分类")}
          </button>
          <div className="library-category-controls" id="library-category-controls">
          <div className="sidebar-heading"><span>{t("主题分类")}</span>{!isGuest && <Link href="/categories" aria-label={t("管理分类")}><FolderTree size={16} /></Link>}</div>
          <CategorySearch query={categoryQuery} onChange={setCategoryQuery} />
          <div className="category-shortcuts">
            <button className={`category-link ${!categoryId ? "active" : ""}`} aria-pressed={!categoryId} onClick={() => filter("category", "")}><span>{t("全部问题")}</span><span>{tasks.length}</span></button>
            {(uncategorizedCount > 0 || categoryId === "uncategorized") && (
              <button className={`category-link ${categoryId === "uncategorized" ? "active" : ""}`} aria-pressed={categoryId === "uncategorized"} onClick={() => filter("category", "uncategorized")}><span>{t("未分类")}</span><span>{uncategorizedCount}</span></button>
            )}
          </div>
          <div className="sidebar-category-list">
            {categoryQuery.trim() ? <>
              {matchingCategories.map((category) => {
                const count = categoryCounts.get(category.id);
                const isActive = categoryId === category.id;
                const kind = categoryKind(category);
                const parent = category.parent_id ? categoryById.get(category.parent_id) : undefined;
                return <button key={category.id} className={`category-link category-link-${kind} ${isActive ? "active" : ""}`} aria-pressed={isActive} onClick={() => filter("category", category.id)}>
                  <span className="category-link-label">
                    {kind === "topic" && <span className="category-hash" aria-hidden="true">#</span>}
                    <span>{categoryLabel(category)}</span>
                    {parent && <span className="category-parent-hint">{categoryLabel(parent)}</span>}
                  </span>
                  <span>{count?.solved ?? 0}/{count?.total ?? 0}</span>
                </button>;
              })}
              {!matchingCategories.length && <p className="category-no-results muted" role="status">{t("没有匹配的分类")}</p>}
            </> : <>
              {groupedCategories.domains.map(({ category, children }) => {
                const count = categoryCounts.get(category.id);
                const solved = count?.solved ?? 0;
                const total = count?.total ?? 0;
                const pct = total > 0 ? Math.min(100, Math.round((solved / total) * 100)) : 0;
                const isComplete = total > 0 && solved >= total;
                const isActive = categoryId === category.id;
                const hasActiveChild = children.some((child) => child.id === categoryId);
                const isExpanded = children.length > 0 && (domainExpanded[category.id] ?? (isActive || hasActiveChild));
                return <div key={category.id} className="category-tree-group">
                  <div className={`category-tree-parent-row ${isActive ? "active" : ""}`}>
                    {children.length > 0 && <button
                      type="button"
                      className="category-expand-btn"
                      aria-label={t(isExpanded ? "收起子类" : "展开子类")}
                      aria-expanded={isExpanded}
                      onClick={() => toggleDomainExpanded(category.id, isExpanded)}
                    >
                      {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    </button>}
                    <button
                      className={`category-link category-link-domain ${children.length ? "has-children" : ""} ${isActive ? "active" : ""} ${isComplete ? "is-complete" : ""}`}
                      aria-pressed={isActive}
                      onClick={() => filter("category", category.id)}
                    >
                      <span className="category-domain-main">
                        <span className="category-domain-top">
                          <span className="category-link-label">{categoryLabel(category)}</span>
                          <span className={`category-domain-count ${isComplete ? "is-complete" : ""}`}>{solved}/{total}</span>
                        </span>
                        <span className="category-domain-progress" aria-hidden="true">
                          <i
                            className={isComplete ? "is-complete" : pct > 0 ? "is-progress" : ""}
                            style={{ width: `${pct}%` }}
                          />
                        </span>
                      </span>
                    </button>
                  </div>
                  {isExpanded && <div className="category-tree-children">
                    {children.map((child) => {
                      const childCount = categoryCounts.get(child.id);
                      const childActive = categoryId === child.id;
                      return <button
                        key={child.id}
                        className={`category-link category-link-topic ${childActive ? "active" : ""}`}
                        aria-pressed={childActive}
                        onClick={() => filter("category", child.id)}
                      >
                        <span className="category-link-label">
                          <span className="category-hash" aria-hidden="true">#</span>
                          <span>{categoryLabel(child)}</span>
                        </span>
                        <span>{childCount?.solved ?? 0}/{childCount?.total ?? 0}</span>
                      </button>;
                    })}
                  </div>}
                </div>;
              })}
              {groupedCategories.orphanTopics.map((category) => {
                const count = categoryCounts.get(category.id);
                const isActive = categoryId === category.id;
                return <button key={category.id} className={`category-link category-link-topic ${isActive ? "active" : ""}`} aria-pressed={isActive} onClick={() => filter("category", category.id)}>
                  <span className="category-link-label">
                    <span className="category-hash" aria-hidden="true">#</span>
                    <span>{categoryLabel(category)}</span>
                  </span>
                  <span>{count?.solved ?? 0}/{count?.total ?? 0}</span>
                </button>;
              })}
            </>}
          </div>
          </div>
        </aside>
        <section className="problem-panel" aria-label={t("题目列表")} ref={problemPanel} tabIndex={-1}>
          <div className="problem-panel-cockpit">
            <CapsuleTabs
              layoutId="problem-source-tabs"
              className="source-tabs"
              ariaLabel={t("题库来源切换")}
              value={source}
              onChange={(nextSource) => filter("source", nextSource)}
              options={[
                { value: "", label: t("ML 练习"), count: mlTasks.length },
                { value: "builtin", label: t("内置练习"), count: builtinCount },
                { value: "custom", label: t("我的问题"), count: personalCustomCount },
                ...(courseCount > 0 ? [{ value: "course", label: t("网站构建课"), count: courseCount }] : []),
              ]}
            />
            <div className="haulix-metrics-bar" aria-label={t("刷题进度概览")}>
              <StatusMetricPill
                label={t("已解")}
                value={`${solvedMlCount}/${mlTasks.length}`}
                tone="mint"
              />
              {attemptedMlCount > 0 ? (
                <StatusMetricPill label={t("进行中")} value={attemptedMlCount} tone="amber" />
              ) : null}
            </div>
          </div>
          <div className="filter-bar"><label className="search-field"><Search size={17} /><input ref={searchInputRef} aria-label={t("搜索问题")} placeholder={t("搜索标题、问题描述或个人解法…")} defaultValue={urlQuery} onFocus={() => { void ensureSearchView().catch(() => undefined); }} onChange={(event) => { const nextVal = event.target.value; setLocalQuery(nextVal); if (nextVal.trim()) void ensureSearchView().catch(() => undefined); filter("q", nextVal); }} /></label>
            <Select value={status || "__all__"} onValueChange={(v) => filter("status", v === "__all__" ? "" : v)}>
              <SelectTrigger className="filter-select" aria-label={t("按状态筛选")}><SelectValue /></SelectTrigger>
              <SelectContent align="end">
                <SelectItem value="__all__">{t("全部状态")}</SelectItem>
                <SelectItem value="unexplored">{locale === "zh-CN" ? "未探索（新内容）" : "Unexplored (Fresh)"}</SelectItem>
                <SelectItem value="todo">{t("未开始")}</SelectItem>
                <SelectItem value="attempted">{t("进行中")}</SelectItem>
                <SelectItem value="solved">{t("已解决")}</SelectItem>
              </SelectContent>
            </Select>
            <Select value={difficulty || "__all__"} onValueChange={(v) => filter("difficulty", v === "__all__" ? "" : v)}>
              <SelectTrigger className="filter-select" aria-label={t("按难度筛选")}><SelectValue /></SelectTrigger>
              <SelectContent align="end">
                <SelectItem value="__all__">{t("全部难度")}</SelectItem>
                <SelectItem value="Easy">Easy</SelectItem>
                <SelectItem value="Medium">Medium</SelectItem>
                <SelectItem value="Hard">Hard</SelectItem>
                <SelectItem value="unset">{t("未设置")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="list-caption"><span>{selectedCategory && selectedCategory.parent_id && categoryById.get(selectedCategory.parent_id) ? `${categoryLabel(categoryById.get(selectedCategory.parent_id)!)} / ${categoryLabel(selectedCategory)}` : ((selectedCategory ? categoryLabel(selectedCategory) : "") || (categoryId === "uncategorized" ? t("未分类") : t("全部分类")))}<span className="muted">{t("· {0} 个问题", filteredTasks.length)}</span></span>
            <Select value={sort} onValueChange={(v) => filter("sort", v)}>
              <SelectTrigger className="is-ghost" aria-label={t("题目排序")}><SelectValue /></SelectTrigger>
              <SelectContent align="end">
                <SelectItem value="default">{t("默认排序")}</SelectItem>
                <SelectItem value="recent">{t("最近更新")}</SelectItem>
                <SelectItem value="opened">{t("最近打开")}</SelectItem>
                <SelectItem value="title">{t("标题排序")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {activeDomainGroup && activeDomainGroup.children.length > 0 && <div className="subtopic-filter-strip" aria-label={t("二级子类筛选")}>
            <button
              type="button"
              className={`subtopic-chip ${categoryId === activeDomainGroup.category.id ? "is-active" : ""}`}
              onClick={() => filter("category", activeDomainGroup.category.id)}
            >
              {t("全部 {0}", categoryLabel(activeDomainGroup.category))}
              <span>{categoryCounts.get(activeDomainGroup.category.id)?.total ?? 0}</span>
            </button>
            {activeDomainGroup.children.map((child) => (
              <button
                key={child.id}
                type="button"
                className={`subtopic-chip subtopic-chip-topic ${categoryId === child.id ? "is-active" : ""}`}
                onClick={() => filter("category", child.id)}
              >
                #{categoryLabel(child)}
                <span>{categoryCounts.get(child.id)?.total ?? 0}</span>
              </button>
            ))}
          </div>}
          {isLoading ? <LoadingState /> : <div className="table-scroll"><table className="problem-table" role="table"><thead role="rowgroup"><tr role="row"><th className="number-column">#</th><th className="status-column">{t("状态")}</th><th>{t("题目")}</th><th>{t("分类")}</th><th>{t("难度")}</th><th className="time-column">{t("最近动态")}</th></tr></thead><tbody role="rowgroup">
            {pageTasks.map((task) => {
              const stamped = formatCompactTime(task.progress.updated_at || task.progress.last_opened_at, locale);
              return <tr role="row" key={task.id}>
              <td className="number-column">{Number.isInteger(task.problem_number) ? String(task.problem_number).padStart(2, "0") : "—"}</td>
              <td className="status-column">{(() => {
                const statusHint = task.progress.status === "solved" && task.progress.completion_source
                  ? `${t(STATUS_LABELS[task.progress.status])} · ${t(COMPLETION_LABELS[task.progress.completion_source])}`
                  : t(STATUS_LABELS[task.progress.status]);
                return task.source === "custom"
                  ? <button className={`status-button status-${task.progress.status}`} title={statusHint} aria-label={t("{0}：{1}", task.progress.status === "solved" ? t("撤销完成") : t("标记已解决"), task.title)} disabled={!!busyId} onClick={() => void toggleSolved(task)}>{task.progress.status === "solved" ? <Check size={18} /> : task.progress.status === "attempted" ? <Clock3 size={16} /> : <Circle size={16} />}</button>
                  : <span className={`status-button status-${task.progress.status}`} title={statusHint} aria-label={statusHint}>{task.progress.status === "solved" ? <Check size={18} /> : task.progress.status === "attempted" ? <Clock3 size={16} /> : <Circle size={16} />}</span>;
              })()}</td>
              <td className="problem-title-cell">
                <span className="problem-title-inline">
                  <Link href={`/problems/${task.id}?returnTo=${encodeURIComponent(returnPath)}`} onClick={rememberPosition} className={`problem-title ${task.progress.status === "solved" ? "solved" : ""}`}>{problemTitle(task, locale)}</Link>
                  {task.source_url && <a className="problem-inline-source" href={task.source_url} title={sourceHost(task.source_url)} target="_blank" rel="noopener noreferrer" aria-label={t("打开来源链接")}><ExternalLink size={12} /></a>}
                </span>
              </td>
              <td><div className="table-categories">{(() => {
                const matched = sortCategoriesByLayer(
                  task.category_ids
                    .map((id) => categoryById.get(id))
                    .filter((category): category is Category => Boolean(category)),
                );
                if (!matched.length) return <span className="muted">—</span>;
                // Deduplicate verbose parent domain pill when a more specific child topic of that domain is already present
                const representedParentIds = new Set(
                  matched.map((cat) => cat.parent_id).filter((pid): pid is string => Boolean(pid)),
                );
                const concise = matched.filter((cat) => !representedParentIds.has(cat.id));
                const list = concise.length ? concise : matched;
                const shown = list.slice(0, 2);
                const extra = list.slice(2);
                return <>
                  {shown.map((category) => {
                    const parent = category.parent_id ? categoryById.get(category.parent_id) : undefined;
                    return (
                      <button
                        key={category.id}
                        className={categoryTagClass(category)}
                        title={parent ? `${categoryLabel(parent)} / ${categoryLabel(category)}` : categoryLabel(category)}
                        onClick={() => filter("category", category.id)}
                      >
                        {categoryLabel(category)}
                      </button>
                    );
                  })}
                  {extra.length > 0 && <span className="tag tag-overflow" title={extra.map((category) => categoryLabel(category)).join(" · ")}>+{extra.length}</span>}
                </>;
              })()}</div></td>
              <td><DifficultyBadge difficulty={task.difficulty} /></td>
              <td className="time-column" title={stamped?.full || undefined}>{stamped ? stamped.short : "—"}</td>
            </tr>;
            })}
          </tbody></table>{!filteredTasks.length && <div className="empty-state"><Search size={30} /><h3>{tasks.length ? t("没有找到匹配的问题") : t("从第一个问题开始")}</h3><p>{tasks.length ? t("试试其他关键词，或清除筛选条件。") : t("点击右上角新增问题，记录你的学习与实践。")}</p>{hasFilters && <button className="button" onClick={() => { setLocalQuery(null); if (searchInputRef.current) searchInputRef.current.value = ""; window.history.replaceState(null, "", "/problems"); }}>{t("清除筛选")}</button>}</div>}</div>}
          {!isLoading && <ListPagination
            label={t("题目分页")}
            summary={t("第 {0}–{1} 题，共 {2} 题", firstTaskIndex + 1, firstTaskIndex + pageTasks.length, filteredTasks.length)}
            page={currentPage}
            pageCount={pageCount}
            onChange={turnPage}
          />}
          {isGuest && <div className="library-footer"><span className="muted">{t("测试用户只能浏览内置练习，数据不会保存。")}</span></div>}
        </section>
      </div>
    </div>
    {isCreating && <TaskForm onClose={() => setIsCreating(false)} onSaved={openCreatedTask} />}
    {isImporting && <ProblemImport
      existingTasks={tasks.filter((task) => task.source === "custom")}
      onClose={() => setIsImporting(false)}
      onImported={finishProblemImport}
    />}
    {isTitleAgentOpen && <ProblemTitleAgent onClose={() => setIsTitleAgentOpen(false)} onApplied={refresh} />}
    {isCategoryAgentOpen && <ProblemCategoryAgent onClose={() => setIsCategoryAgentOpen(false)} onApplied={async (result) => {
      await refresh();
      setMessage(locale === "zh-CN"
        ? `已为 ${result.updated} 道题目分配分类${result.created_categories ? `（新增 ${result.created_categories} 个分类）` : ""}。`
        : `Assigned categories to ${result.updated} problem(s)${result.created_categories ? ` (${result.created_categories} new)` : ""}.`);
    }} />}
    {isAgentOpen && <ProblemAgent onClose={() => setIsAgentOpen(false)} onImported={(report) => {
      setIsAgentOpen(false);
      finishProblemImport(report);
    }} />}
    {isExportOpen && <BackupExportModal
      tasks={tasks}
      categories={categories}
      studyPlans={studyPlans}
      onClose={() => setIsExportOpen(false)}
      onExported={(notice) => {
        setIsExportOpen(false);
        setMessage(notice);
      }}
    />}
    {backup !== null && <BackupRestoreModal
      backup={backup}
      existingTasks={tasks}
      onClose={() => setBackup(null)}
      onRestored={finishRestoreBackup}
    />}
  </main>;
}
