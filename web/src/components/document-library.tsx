"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Clock,
  FolderKanban,
  FolderOpen,
  LayoutGrid,
  List,
  Pencil,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import {
  documentCategoryName,
  documentCategoryPath,
  documentTitle,
  fileSize,
  type DocumentCategory,
  type DocumentLibrary as Library,
  type DocumentPreview,
  type DocumentProjectSource,
  type StoredDocument,
} from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";
import { useLibrary } from "./library-provider";
import { DocumentBookCover } from "./document-cover";
import type { SavedProject } from "./projects-library";
import { BookshelfEmptyIllustration } from "./empty-illustrations";
import { DialogLoading, LoadingState } from "./loading-state";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, SnapCarousel } from "./primitives";
import { ErrorNotice, Modal } from "./ui";

const DocumentReader = dynamic(
  () => import("./document-reader").then((module) => module.DocumentReader),
  { loading: () => <LoadingState /> },
);

const DocumentOrganizationAgent = dynamic(
  () => import("./document-organization-agent").then((module) => module.DocumentOrganizationAgent),
  { loading: DialogLoading },
);
const ProjectAssemblerModal = dynamic(
  () => import("./project-assembler-modal").then((module) => module.ProjectAssemblerModal),
  { loading: DialogLoading },
);

type ShelfSort = "recent" | "newest" | "name";
type ShelfLayout = "shelf" | "list";

const DOCS_PREFS_KEY = "torchcode_docs_prefs_v1";

export function DocumentLibrary({ initialLibrary = null }: { initialLibrary?: Library | null }) {
  const { t, locale } = useLanguage();
  const router = useRouter();
  const { account, tasks, categories: problemCategories, study_plans: plans = [], refresh: refreshProblems } = useLibrary();
  const isReadOnly = account?.role === "guest";
  const canCreateProblems = !account || account.role === "owner";

  const [library, setLibrary] = useState<Library | null>(initialLibrary);
  const [selectedId, setSelectedId] = useState("");
  const [shelfLayout, setShelfLayout] = useState<ShelfLayout>("shelf");
  const [sortBy, setSortBy] = useState<ShelfSort>("recent");
  const [query, setQuery] = useState("");
  const [format, setFormat] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const prefsHydrated = useRef(false);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      try {
        const raw = window.localStorage.getItem(DOCS_PREFS_KEY);
        if (raw) {
          const saved = JSON.parse(raw) as Partial<{
            shelfLayout: ShelfLayout;
            sortBy: ShelfSort;
            format: string;
            categoryFilter: string;
          }>;
          if (saved.shelfLayout === "shelf" || saved.shelfLayout === "list") setShelfLayout(saved.shelfLayout);
          if (saved.sortBy === "recent" || saved.sortBy === "newest" || saved.sortBy === "name") setSortBy(saved.sortBy);
          if (typeof saved.format === "string") setFormat(saved.format);
          if (typeof saved.categoryFilter === "string") setCategoryFilter(saved.categoryFilter);
        }
      } catch {
        // ignore storage errors
      } finally {
        prefsHydrated.current = true;
      }
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!prefsHydrated.current) return;
    try {
      window.localStorage.setItem(
        DOCS_PREFS_KEY,
        JSON.stringify({ shelfLayout, sortBy, format, categoryFilter }),
      );
    } catch {
      // ignore storage errors
    }
  }, [shelfLayout, sortBy, format, categoryFilter]);
  const [organizationScope, setOrganizationScope] = useState<StoredDocument[] | null>(null);
  const [error, setError] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<StoredDocument | null>(null);
  const [pendingRename, setPendingRename] = useState<StoredDocument | null>(null);
  const [name, setName] = useState("");
  const [titleChinese, setTitleChinese] = useState("");
  const [titleEnglish, setTitleEnglish] = useState("");
  const [editingCategory, setEditingCategory] = useState("");
  const [newCatZh, setNewCatZh] = useState("");
  const [newCatEn, setNewCatEn] = useState("");
  const [newCatParentId, setNewCatParentId] = useState("");
  const [isCreatingCat, setIsCreatingCat] = useState(false);
  const [isChanging, setIsChanging] = useState(false);
  const [modalError, setModalError] = useState("");
  const [projectSource, setProjectSource] = useState<DocumentProjectSource | null>(null);
  const [createdProjectNotice, setCreatedProjectNotice] = useState<{ project: SavedProject; addedProblems: number } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [previewCache] = useState(() => new Map<string, DocumentPreview>());
  const pendingProgressRef = useRef<Map<string, { page: number; zoom: number; scrollTop: number; openedAt: string }>>(new Map());

  const documents = useMemo(() => library?.documents ?? [], [library]);
  const categories = useMemo(() => library?.categories ?? [], [library]);
  const categoriesById = useMemo(() => new Map(categories.map((category) => [category.id, category])), [categories]);
  const selected = documents.find((item) => item.id === selectedId);
  const usedBytes = library?.used_bytes ?? 0;
  const quotaBytes = library?.quota_bytes ?? 500 * 1024 * 1024;
  const quotaPct = Math.min(100, Math.max(usedBytes > 0 ? 2 : 0, Math.round((usedBytes / Math.max(1, quotaBytes)) * 100)));

  const recentDocs = useMemo(
    () =>
      documents
        .filter((item) => Boolean(item.last_opened_at))
        .sort((a, b) => (b.last_opened_at ?? "").localeCompare(a.last_opened_at ?? ""))
        .slice(0, 4),
    [documents],
  );

  const categoryTree = useMemo(() => {
    const parents = categories.filter((c) => !c.parent_id);
    const childrenByParent = new Map<string, DocumentCategory[]>();
    for (const c of categories) {
      if (c.parent_id && categoriesById.has(c.parent_id)) {
        const list = childrenByParent.get(c.parent_id) || [];
        list.push(c);
        childrenByParent.set(c.parent_id, list);
      }
    }
    return { parents, childrenByParent };
  }, [categories, categoriesById]);

  const activeCategoryObj = categoryFilter && categoryFilter !== "recent" && categoryFilter !== "uncategorized"
    ? categoriesById.get(categoryFilter)
    : undefined;
  const activeParentId = activeCategoryObj
    ? (activeCategoryObj.parent_id && categoriesById.has(activeCategoryObj.parent_id)
      ? activeCategoryObj.parent_id
      : activeCategoryObj.id)
    : "";
  const activeSubCategories = activeParentId ? (categoryTree.childrenByParent.get(activeParentId) ?? []) : [];

  const categoryCounts = useMemo(() => {
    const directCounts = new Map<string, number>();
    const rollupCounts = new Map<string, number>();
    let uncategorized = 0;
    for (const doc of documents) {
      if (!doc.category_id) {
        uncategorized += 1;
        continue;
      }
      directCounts.set(doc.category_id, (directCounts.get(doc.category_id) || 0) + 1);
      rollupCounts.set(doc.category_id, (rollupCounts.get(doc.category_id) || 0) + 1);
      const cat = categoriesById.get(doc.category_id);
      if (cat?.parent_id) {
        rollupCounts.set(cat.parent_id, (rollupCounts.get(cat.parent_id) || 0) + 1);
      }
    }
    return { directCounts, rollupCounts, uncategorized };
  }, [documents, categoriesById]);

  const filtered = useMemo(() => {
    const search = query.trim().toLocaleLowerCase();
    const childIds = new Set(
      (categoryTree.childrenByParent.get(categoryFilter) ?? []).map((child) => child.id),
    );
    const list = documents.filter((item) => {
      const category = item.category_id ? categoriesById.get(item.category_id) : undefined;
      const parentCategory = category?.parent_id ? categoriesById.get(category.parent_id) : undefined;
      if (format && item.format !== format) return false;
      if (categoryFilter === "recent" && !item.last_opened_at) return false;
      if (categoryFilter === "uncategorized" && item.category_id) return false;
      if (
        categoryFilter &&
        categoryFilter !== "recent" &&
        categoryFilter !== "uncategorized" &&
        item.category_id !== categoryFilter &&
        !childIds.has(item.category_id ?? "")
      ) {
        return false;
      }
      if (!search) return true;
      return [
        item.name,
        item.title_zh,
        item.title_en,
        category ? category.name_zh : "",
        category ? category.name_en : "",
        parentCategory ? parentCategory.name_zh : "",
        parentCategory ? parentCategory.name_en : "",
      ].some((value) => value.toLocaleLowerCase().includes(search));
    });
    return [...list].sort((a, b) => {
      if (sortBy === "name") {
        return documentTitle(a, locale).localeCompare(documentTitle(b, locale), locale);
      }
      if (sortBy === "newest") {
        return b.created_at.localeCompare(a.created_at);
      }
      const aRecent = a.last_opened_at || "";
      const bRecent = b.last_opened_at || "";
      if (aRecent !== bRecent) return bRecent.localeCompare(aRecent);
      return b.created_at.localeCompare(a.created_at);
    });
  }, [documents, categoriesById, categoryTree, format, categoryFilter, query, sortBy, locale]);

  const refresh = useCallback(async () => {
    const fresh = await api<Library>("/documents", { cache: "no-store" });
    setLibrary(fresh);
    router.refresh();
  }, [router]);

  useEffect(() => {
    const controller = new AbortController();
    const requested = new URLSearchParams(window.location.search).get("id");
    if (requested) {
      queueMicrotask(() => {
        if (!controller.signal.aborted) setSelectedId(requested);
      });
    }
    // Always revalidate fresh server state on mount so Next.js Router Cache never resurrects stale categories/titles.
    void api<Library>("/documents", { signal: controller.signal, cache: "no-store" })
      .then((result) => {
        if (controller.signal.aborted) return;
        setLibrary(result);
      })
      .catch((failure) => {
        if (!controller.signal.aborted && !initialLibrary) setError(errorMessage(failure));
      });
    return () => controller.abort();
  }, [initialLibrary]);

  function flushPendingProgressToShelf() {
    const entries = pendingProgressRef.current;
    if (entries.size === 0) return;
    const snapshot = new Map(entries);
    entries.clear();
    setLibrary(
      (current) =>
        current && {
          ...current,
          documents: current.documents.map((item) => {
            const p = snapshot.get(item.id);
            return p
              ? { ...item, page: p.page, zoom: p.zoom, scroll_top: p.scrollTop, last_opened_at: p.openedAt }
              : item;
          }),
        },
    );
  }

  function openDocument(item: StoredDocument) {
    setSelectedId(item.id);
    window.history.replaceState(null, "", `/documents?id=${encodeURIComponent(item.id)}`);
  }

  function backToShelf() {
    flushPendingProgressToShelf();
    setSelectedId("");
    window.history.replaceState(null, "", "/documents");
  }

  const rememberProgress = useCallback((id: string, page: number, zoom: number, scrollTop: number) => {
    pendingProgressRef.current.set(id, { page, zoom, scrollTop, openedAt: new Date().toISOString() });
  }, []);

  async function upload(files: File[]) {
    if (!files.length || isUploading || isReadOnly) return;
    setIsUploading(true);
    setError("");
    const failures: string[] = [];
    let lastUploaded: StoredDocument | null = null;
    for (const [index, file] of files.entries()) {
      setUploadProgress(t("正在上传 {0}/{1}：{2}", index + 1, files.length, file.name));
      try {
        if (file.size > (library?.max_file_bytes ?? 30 * 1024 * 1024)) throw new Error(t("单份文档不能超过 30 MB。"));
        lastUploaded = await api<StoredDocument>(`/documents?name=${encodeURIComponent(file.name)}`, {
          method: "POST",
          body: file,
          headers: { "Content-Type": "application/octet-stream" },
        });
      } catch (failure) {
        failures.push(`${file.name}：${errorMessage(failure)}`);
      }
    }
    try {
      await refresh();
      if (lastUploaded && files.length === 1) openDocument(lastUploaded);
    } catch (failure) {
      failures.push(errorMessage(failure));
    }
    setError(failures.join("\n"));
    setUploadProgress("");
    setIsUploading(false);
    if (fileInput.current) fileInput.current.value = "";
  }

  async function remove() {
    if (!pendingDelete) return;
    setIsChanging(true);
    setModalError("");
    try {
      const result = await api<{ used_bytes: number }>(`/documents/${pendingDelete.id}`, { method: "DELETE" });
      previewCache.delete(pendingDelete.id);
      setLibrary(
        (current) =>
          current && {
            ...current,
            used_bytes: result.used_bytes,
            documents: current.documents.filter((item) => item.id !== pendingDelete.id),
          },
      );
      if (selectedId === pendingDelete.id) backToShelf();
      setPendingDelete(null);
    } catch (failure) {
      setModalError(errorMessage(failure));
    } finally {
      setIsChanging(false);
    }
  }

  function editDocument(item: StoredDocument) {
    setPendingRename(item);
    setName(item.name);
    setTitleChinese(item.title_zh);
    setTitleEnglish(item.title_en);
    setEditingCategory(item.category_id ?? "");
    setNewCatZh("");
    setNewCatEn("");
    setNewCatParentId("");
    setModalError("");
  }

  async function createCategoryInline() {
    if (!newCatZh.trim() || isCreatingCat) return;
    setIsCreatingCat(true);
    setModalError("");
    try {
      const created = await api<DocumentCategory>("/documents/categories", {
        method: "POST",
        body: JSON.stringify({
          name_zh: newCatZh.trim(),
          name_en: newCatEn.trim() || newCatZh.trim(),
          parent_id: newCatParentId || null,
        }),
      });
      await refresh();
      setEditingCategory(created.id);
      setNewCatZh("");
      setNewCatEn("");
      setNewCatParentId("");
    } catch (failure) {
      setModalError(errorMessage(failure));
    } finally {
      setIsCreatingCat(false);
    }
  }

  async function rename() {
    if (!pendingRename) return;
    setIsChanging(true);
    setModalError("");
    try {
      const result = await api<StoredDocument>(`/documents/${pendingRename.id}`, {
        method: "PATCH",
        body: JSON.stringify({ name, title_zh: titleChinese, title_en: titleEnglish, category_id: editingCategory || null }),
      });
      setLibrary(
        (current) =>
          current && {
            ...current,
            documents: current.documents.map((item) =>
              item.id === pendingRename.id
                ? { ...item, name: result.name, title_zh: result.title_zh, title_en: result.title_en, category_id: result.category_id }
                : item,
            ),
          },
      );
      setPendingRename(null);
    } catch (failure) {
      setModalError(errorMessage(failure));
    } finally {
      setIsChanging(false);
    }
  }

  function startProjectFromBook(item: StoredDocument) {
    setProjectSource({
      documentId: item.id,
      documentName: item.name,
      documentTitle: documentTitle(item, locale),
    });
  }

  return (
    <main
      className={`documents-workspace ${selected ? "is-reading" : "is-bookshelf"}`}
      onDragOver={(event) => {
        if (selected || isReadOnly) return;
        event.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setIsDragging(false);
      }}
      onDrop={(event) => {
        if (selected || isReadOnly) return;
        event.preventDefault();
        setIsDragging(false);
        void upload(Array.from(event.dataTransfer.files));
      }}
    >
      {selected ? (
        <DocumentReader
          key={selected.id}
          document={selected}
          previews={previewCache}
          isReadOnly={isReadOnly}
          onBackToShelf={backToShelf}
          onProgress={rememberProgress}
          onCreateProject={canCreateProblems ? setProjectSource : undefined}
        />
      ) : (
        <div className="bookshelf-scroll workspace-scroll">
          <div className="bookshelf-inner">
            <header className="bookshelf-header">
              <div className="bookshelf-title-block">
                <h1>{t("文档书架")}</h1>
                <p>
                  {t("集中管理你的论文、讲义与笔记，点击即开高清阅读、涂鸦批注，或一键生成实战项目。")}
                </p>
              </div>
              <div className="bookshelf-header-actions">
                <div className="bookshelf-quota-pill" title={t("文档存储用量")}>
                  <span>{fileSize(usedBytes)} / 500 MB</span>
                  <span className="bookshelf-quota-track" aria-hidden="true">
                    <span className="bookshelf-quota-fill" style={{ width: `${quotaPct}%` }} />
                  </span>
                </div>
                <button
                  type="button"
                  className="icon-button"
                  data-sidebar-toggle="true"
                  title={t(shelfLayout === "shelf" ? "切换为列表视图" : "切换为书架视图")}
                  aria-label={t(shelfLayout === "shelf" ? "切换为列表视图" : "切换为书架视图")}
                  onClick={() => setShelfLayout((prev) => (prev === "shelf" ? "list" : "shelf"))}
                >
                  {shelfLayout === "shelf" ? <List size={16} /> : <LayoutGrid size={16} />}
                </button>
                {canCreateProblems && documents.length > 0 && (
                  <button type="button" className="button" onClick={() => setOrganizationScope(documents)}>
                    <Sparkles size={15} />
                    {t("AI 整理书架")}
                  </button>
                )}
                {!isReadOnly && (
                  <button
                    type="button"
                    className={documents.length > 0 ? "button button-primary" : "button"}
                    disabled={isUploading}
                    onClick={() => fileInput.current?.click()}
                  >
                    <Upload size={15} />
                    {t(isUploading ? "上传中…" : "上传文档")}
                  </button>
                )}
                <input
                  className="visually-hidden"
                  tabIndex={-1}
                  type="file"
                  multiple
                  aria-label={t("上传文档")}
                  accept=".pdf,.doc,.docx,.md,.txt"
                  ref={fileInput}
                  onChange={(event) => void upload(Array.from(event.target.files ?? []))}
                />
              </div>
            </header>

            {isDragging && (
              <div className="bookshelf-drop-banner" role="status">
                <Upload size={22} />
                <span>{t("松开鼠标，将文档放入书架（支持 PDF · DOC · DOCX · MD · TXT，单份最大 30 MB）")}</span>
              </div>
            )}
            {uploadProgress && <p className="bookshelf-progress" role="status">{uploadProgress}</p>}
            <ErrorNotice
              message={error}
              onRetry={() => void refresh().then(() => setError("")).catch((failure) => setError(errorMessage(failure)))}
            />

            {/* Category shelf tabs & search controls */}
            {documents.length > 0 && (
              <section className="bookshelf-controls" aria-label={t("书架筛选")}>
                <SnapCarousel
                  trackClassName="bookshelf-shelf-tabs"
                  role="tablist"
                  ariaLabel={t("文档分类")}
                  prevLabel={t("向左滚动")}
                  nextLabel={t("向右滚动")}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={categoryFilter === ""}
                    className={`shelf-tab ${categoryFilter === "" ? "is-active" : ""}`}
                    onClick={() => setCategoryFilter("")}
                  >
                    {t("全部")} <span>{documents.length}</span>
                  </button>
                  {categoryTree.parents.map((category) => (
                    <button
                      key={category.id}
                      type="button"
                      role="tab"
                      aria-selected={activeParentId === category.id}
                      className={`shelf-tab ${activeParentId === category.id ? "is-active" : ""}`}
                      onClick={() => setCategoryFilter(category.id)}
                    >
                      {documentCategoryName(category, locale)} <span>{categoryCounts.rollupCounts.get(category.id) || 0}</span>
                    </button>
                  ))}
                  {categoryCounts.uncategorized > 0 && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={categoryFilter === "uncategorized"}
                      className={`shelf-tab ${categoryFilter === "uncategorized" ? "is-active" : ""}`}
                      onClick={() => setCategoryFilter("uncategorized")}
                    >
                      {t("未分类")} <span>{categoryCounts.uncategorized}</span>
                    </button>
                  )}
                </SnapCarousel>

                {activeParentId && activeSubCategories.length > 0 && (
                  <div className="bookshelf-subtabs" role="tablist" aria-label={t("二级子类")}>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={categoryFilter === activeParentId}
                      className={`shelf-subtab ${categoryFilter === activeParentId ? "is-active" : ""}`}
                      onClick={() => setCategoryFilter(activeParentId)}
                    >
                      {t("全部 {0}", documentCategoryName(categoriesById.get(activeParentId)!, locale))}
                      <span>{categoryCounts.rollupCounts.get(activeParentId) || 0}</span>
                    </button>
                    {activeSubCategories.map((sub) => (
                      <button
                        key={sub.id}
                        type="button"
                        role="tab"
                        aria-selected={categoryFilter === sub.id}
                        className={`shelf-subtab ${categoryFilter === sub.id ? "is-active" : ""}`}
                        onClick={() => setCategoryFilter(sub.id)}
                      >
                        {documentCategoryName(sub, locale)}
                        <span>{categoryCounts.directCounts.get(sub.id) || 0}</span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="bookshelf-filter-row">
                  <label className="search-field bookshelf-search">
                    <Search size={15} />
                    <input
                      type="search"
                      aria-label={t("搜索文档")}
                      placeholder={t("搜索文档名称或分类…")}
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                    />
                  </label>
                  <Select value={format || "__all__"} onValueChange={(v) => setFormat(v === "__all__" ? "" : v)}>
                    <SelectTrigger aria-label={t("文件类型")}><SelectValue /></SelectTrigger>
                    <SelectContent align="end">
                      <SelectItem value="__all__">{t("全部类型")}</SelectItem>
                      {["pdf", "doc", "docx", "md", "txt"].map((item) => (
                        <SelectItem key={item} value={item}>{item.toUpperCase()}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select value={sortBy} onValueChange={(v) => setSortBy(v as ShelfSort)}>
                    <SelectTrigger aria-label={t("排序方式")}><SelectValue /></SelectTrigger>
                    <SelectContent align="end">
                      <SelectItem value="recent">{t("最近阅读")}</SelectItem>
                      <SelectItem value="newest">{t("最新上传")}</SelectItem>
                      <SelectItem value="name">{t("按名称")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </section>
            )}

            {/* Continue Reading Strip: only shown when shelf is large & not already sorted by recent, avoiding duplicate cards */}
            {!query.trim() && !format && !categoryFilter && sortBy !== "recent" && documents.length > 8 && recentDocs.length > 0 && (
              <section className="bookshelf-section" aria-label={t("继续阅读")}>
                <h2 className="bookshelf-section-title">
                  <Clock size={14} />
                  {t("继续阅读")}
                </h2>
                <SnapCarousel
                  trackClassName="bookshelf-recent-strip"
                  ariaLabel={t("继续阅读")}
                  prevLabel={t("向左滚动")}
                  nextLabel={t("向右滚动")}
                >
                  {recentDocs.map((item) => {
                    const category = item.category_id && categoriesById.get(item.category_id);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`recent-book-pill format-accent-${item.format}`}
                        onClick={() => openDocument(item)}
                      >
                        <span className={`book-format-badge format-${item.format}`}>{item.format.toUpperCase()}</span>
                        <span className="recent-book-meta">
                          <strong title={item.name}>{documentTitle(item, locale)}</strong>
                          <small>
                            {item.format === "pdf" || item.format === "doc"
                              ? t("读到第 {0} 页", item.page)
                              : t("上次阅读")}
                            {category ? ` · ${documentCategoryPath(category, categoriesById, locale)}` : ""}
                          </small>
                        </span>
                      </button>
                    );
                  })}
                </SnapCarousel>
              </section>
            )}

            {/* Empty / Loading states */}
            {!library && !error && <p className="muted bookshelf-status" role="status">{t("加载中…")}</p>}
            {library && !documents.length && (
              <section className="bookshelf-empty-state">
                <BookshelfEmptyIllustration />
                <h2>{t("你的个人学习书架还是空的")}</h2>
                <p>{t("拖入或上传论文、课程讲义与技术笔记（PDF / DOCX / MD / TXT，单份最大 30 MB），即可高清阅读、画笔批注，或一键生成实战项目。")}</p>
                {!isReadOnly && (
                  <button type="button" className="button button-primary" onClick={() => fileInput.current?.click()}>
                    <Upload size={15} />
                    {t("上传第一份文档")}
                  </button>
                )}
              </section>
            )}

            {library && documents.length > 0 && !filtered.length && (
              <div className="bookshelf-no-match">
                <FolderOpen size={28} />
                <p>{t("当前筛选下没有匹配的文档")}</p>
                <button
                  type="button"
                  className="button button-small"
                  onClick={() => {
                    setQuery("");
                    setFormat("");
                    setCategoryFilter("");
                  }}
                >
                  {t("重置筛选")}
                </button>
              </div>
            )}

            {/* Bookshelf Grid or Compact List */}
            {filtered.length > 0 && shelfLayout === "shelf" && (
              <section className="bookshelf-section" aria-label={t("文档列表")}>
                <div className="bookshelf-grid">
                  {filtered.map((item) => {
                    const category = item.category_id && categoriesById.get(item.category_id);
                    return (
                      <article key={item.id} className={`book-card format-accent-${item.format}`}>
                        <button type="button" className="book-cover-hit document-open" onClick={() => openDocument(item)}>
                          <DocumentBookCover document={item} />
                          <div className="book-card-info">
                            <h3 className="book-title" title={item.name}>
                              {documentTitle(item, locale)}
                            </h3>
                            <div className="book-meta-row">
                              <span className="book-category-chip" title={category ? documentCategoryPath(category, categoriesById, locale) : t("未分类")}>
                                {category ? documentCategoryPath(category, categoriesById, locale) : t("未分类")}
                              </span>
                              <span className="book-size-date">
                                {fileSize(item.size)} · {new Date(item.created_at).toLocaleDateString(locale)}
                              </span>
                            </div>
                          </div>
                        </button>
                        <div className="book-card-footer">
                          {canCreateProblems && (
                            <button type="button" className="text-button" onClick={() => startProjectFromBook(item)}>
                              <FolderKanban size={13} />
                              {t("建项目")}
                            </button>
                          )}
                          {!isReadOnly && (
                            <div className="book-card-icon-actions">
                              <button
                                type="button"
                                className="icon-button"
                                aria-label={t("编辑 {0}", item.name)}
                                title={t("编辑文档资料")}
                                onClick={() => editDocument(item)}
                              >
                                <Pencil size={13} />
                              </button>
                              <button
                                type="button"
                                className="icon-button danger"
                                aria-label={t("删除 {0}", item.name)}
                                title={t("删除")}
                                onClick={() => {
                                  setPendingDelete(item);
                                  setModalError("");
                                }}
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            )}

            {filtered.length > 0 && shelfLayout === "list" && (
              <section className="bookshelf-section" aria-label={t("文档列表")}>
                <div className="bookshelf-table-wrap">
                  <table className="bookshelf-table">
                    <thead>
                      <tr>
                        <th>{t("文档名称")}</th>
                        <th>{t("分类")}</th>
                        <th>{t("类型")}</th>
                        <th>{t("进度")}</th>
                        <th>{t("大小")}</th>
                        <th>{t("操作")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.map((item) => {
                        const category = item.category_id && categoriesById.get(item.category_id);
                        return (
                          <tr key={item.id}>
                            <td>
                              <button type="button" className="bookshelf-row-title document-open" onClick={() => openDocument(item)}>
                                {documentTitle(item, locale)}
                              </button>
                            </td>
                            <td>{category ? documentCategoryPath(category, categoriesById, locale) : "—"}</td>
                            <td>
                              <span className={`book-format-badge format-${item.format}`}>{item.format.toUpperCase()}</span>
                            </td>
                            <td>
                              {item.last_opened_at
                                ? item.format === "pdf" || item.format === "doc"
                                  ? t("第 {0} 页", item.page)
                                  : t("已读")
                                : "—"}
                            </td>
                            <td>{fileSize(item.size)}</td>
                            <td>
                              <div className="bookshelf-row-actions">
                                {canCreateProblems && (
                                  <button type="button" className="text-button" onClick={() => startProjectFromBook(item)}>
                                    {t("建项目")}
                                  </button>
                                )}
                                {!isReadOnly && (
                                  <>
                                    <button type="button" className="icon-button" aria-label={t("编辑 {0}", item.name)} onClick={() => editDocument(item)}>
                                      <Pencil size={13} />
                                    </button>
                                    <button
                                      type="button"
                                      className="icon-button danger"
                                      aria-label={t("删除 {0}", item.name)}
                                      onClick={() => {
                                        setPendingDelete(item);
                                        setModalError("");
                                      }}
                                    >
                                      <Trash2 size={13} />
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </div>
        </div>
      )}

      {pendingDelete && (
        <Modal title={t("删除文档")} onClose={() => setPendingDelete(null)} isBusy={isChanging}>
          <p>{t("确定删除“{0}”吗？文件和阅读记录将被永久移除。", pendingDelete.name)}</p>
          <ErrorNotice message={modalError} />
          <div className="modal-actions">
            <button className="button" disabled={isChanging} onClick={() => setPendingDelete(null)}>
              {t("取消")}
            </button>
            <button className="button button-danger" disabled={isChanging} onClick={() => void remove()}>
              <Trash2 size={14} />
              {t("删除")}
            </button>
          </div>
        </Modal>
      )}

      {pendingRename && (
        <Modal title={t("编辑文档资料")} onClose={() => setPendingRename(null)} isBusy={isChanging}>
          <form
            className="form-stack"
            onSubmit={(event) => {
              event.preventDefault();
              void rename();
            }}
          >
            <label className="form-label">
              {t("文件名称")}
              <input className="field" autoFocus required maxLength={200} value={name} onChange={(event) => setName(event.target.value)} />
            </label>
            <label className="form-label">
              {t("中文显示名")}
              <input className="field" maxLength={200} value={titleChinese} onChange={(event) => setTitleChinese(event.target.value)} />
            </label>
            <label className="form-label">
              {t("英文显示名")}
              <input className="field" maxLength={200} value={titleEnglish} onChange={(event) => setTitleEnglish(event.target.value)} />
            </label>
            <label className="form-label">
              {t("文档分类（支持两级：一级领域 / 二级子类）")}
              <select className="field" value={editingCategory} onChange={(event) => setEditingCategory(event.target.value)}>
                <option value="">{t("未分类")}</option>
                {categoryTree.parents.map((parent) => [
                  <option key={parent.id} value={parent.id}>
                    {documentCategoryName(parent, locale)}
                  </option>,
                  ...(categoryTree.childrenByParent.get(parent.id) ?? []).map((child) => (
                    <option key={child.id} value={child.id}>
                      {`  └ ${documentCategoryName(parent, locale)} / ${documentCategoryName(child, locale)}`}
                    </option>
                  )),
                ])}
              </select>
            </label>
            <details className="doc-cat-create-box">
              <summary>{t("+ 新建一级 / 二级文档分类")}</summary>
              <div className="doc-cat-create-body">
                <label className="form-label">
                  {t("上级分类（留空则创建一级分类）")}
                  <select className="field" value={newCatParentId} onChange={(event) => setNewCatParentId(event.target.value)}>
                    <option value="">{t("作为一级分类（例如：机器学习）")}</option>
                    {categoryTree.parents.map((parent) => (
                      <option key={parent.id} value={parent.id}>
                        {t("挂载到「{0}」下（二级子类）", documentCategoryName(parent, locale))}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="doc-cat-create-inputs">
                  <input
                    className="field"
                    maxLength={60}
                    placeholder={t("中文名称（如：机器学习 或 CS336）")}
                    value={newCatZh}
                    onChange={(event) => setNewCatZh(event.target.value)}
                  />
                  <input
                    className="field"
                    maxLength={60}
                    placeholder={t("英文名称（可选，如：Machine Learning）")}
                    value={newCatEn}
                    onChange={(event) => setNewCatEn(event.target.value)}
                  />
                </div>
                <button
                  type="button"
                  className="button button-small"
                  disabled={isCreatingCat || !newCatZh.trim()}
                  onClick={() => void createCategoryInline()}
                >
                  {isCreatingCat ? t("创建中…") : t("创建并选中此分类")}
                </button>
              </div>
            </details>
            <ErrorNotice message={modalError} />
            <div className="modal-actions">
              <button className="button" type="button" disabled={isChanging} onClick={() => setPendingRename(null)}>
                <X size={14} />
                {t("取消")}
              </button>
              <button className="button button-primary" disabled={isChanging || !name.trim()}>
                {t("保存")}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {organizationScope && (
        <DocumentOrganizationAgent
          documents={organizationScope}
          categories={categories}
          onClose={() => setOrganizationScope(null)}
          onApplied={() => {
            setOrganizationScope(null);
            setError("");
            void refresh().catch((failure) => setError(errorMessage(failure)));
          }}
        />
      )}

      {projectSource && (
        <ProjectAssemblerModal
          initialDocument={projectSource}
          documents={documents}
          tasks={tasks}
          categories={problemCategories}
          plans={plans}
          onClose={() => setProjectSource(null)}
          onSaved={(project, addedProblems = 0) => {
            setProjectSource(null);
            setCreatedProjectNotice({ project, addedProblems });
            if (addedProblems > 0) {
              void refreshProblems().catch(() => undefined);
            }
          }}
        />
      )}

      {createdProjectNotice && (
        <Modal title={t("项目已创建")} onClose={() => setCreatedProjectNotice(null)}>
          <p>
            {createdProjectNotice.addedProblems > 0
              ? t("项目「{0}」已保存到项目库，同时已自动导入 {1} 道配套练习题。", createdProjectNotice.project.title, createdProjectNotice.addedProblems)
              : t("项目「{0}」已保存到项目库，可前往导出本地运行。", createdProjectNotice.project.title)}
          </p>
          <div className="modal-actions">
            <button className="button" type="button" onClick={() => setCreatedProjectNotice(null)}>
              {t("继续阅读")}
            </button>
            <Link className="button button-primary" href="/projects">
              <FolderKanban size={14} />
              {t("前往项目库")}
            </Link>
          </div>
        </Modal>
      )}
    </main>
  );
}
