"use client";

import { useLanguage } from "@/lib/i18n";

import { FormEvent, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { Check, ChevronDown, FolderTree, GripVertical, Merge, Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import { api, Category, type CategoryKind, errorMessage } from "@/lib/api";
import { categoryKind, countCategoryProblems, findCategories, groupCategoriesByLayer, hasSameCategoryOrder } from "@/lib/categories";
import { CategoryOrderEditor } from "./category-order-editor";
import { CategorySearch } from "./category-search";
import { useLibrary } from "./library-provider";
import { ListPagination } from "./list-pagination";
import { ErrorNotice, Modal } from "./ui";
import { DialogLoading } from "./loading-state";

const CategoryCleanup = dynamic(() => import("./category-cleanup").then((module) => module.CategoryCleanup), { loading: DialogLoading });
const CategoryOrderAgent = dynamic(() => import("./category-order-agent").then((module) => module.CategoryOrderAgent), { loading: DialogLoading });
const ProblemCategoryAgent = dynamic(() => import("./problem-category-agent").then((module) => module.ProblemCategoryAgent), { loading: DialogLoading });
const CategoryWebAiModal = dynamic(() => import("./category-web-ai").then((module) => module.CategoryWebAiModal), { loading: DialogLoading });

type CategoryAction = { type: "rename" | "merge" | "delete"; category: Category };
type CategorySort = "manual" | "name" | "name-desc" | "newest" | "oldest";
const CATEGORIES_PER_PAGE = 15;

function creationTime(category: Category) {
  const time = Date.parse(category.created_at || "");
  return Number.isFinite(time) ? time : null;
}

export function CategoryManager() {
  const { t, locale, categoryLabel } = useLanguage();
  const { account, categories, tasks, isLoading, error: libraryError, refresh, saveCategoryOrder } = useLibrary();
  const canManage = account?.role !== "guest";
  const [newName, setNewName] = useState("");
  const [newKind, setNewKind] = useState<CategoryKind>("domain");
  const [newParentId, setNewParentId] = useState("");
  const [action, setAction] = useState<CategoryAction | null>(null);
  const [chineseName, setChineseName] = useState("");
  const [englishName, setEnglishName] = useState("");
  const [editKind, setEditKind] = useState<CategoryKind>("domain");
  const [editParentId, setEditParentId] = useState("");
  const [targetId, setTargetId] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<CategorySort>("manual");
  const [page, setPage] = useState(1);
  const [isReordering, setIsReordering] = useState(false);
  const [isCleaning, setIsCleaning] = useState(false);
  const [isAiSorting, setIsAiSorting] = useState(false);
  const [isAssigningProblems, setIsAssigningProblems] = useState(false);
  const [isWebAiOpen, setIsWebAiOpen] = useState(false);
  const [isAiMenuOpen, setIsAiMenuOpen] = useState(false);
  const aiMenuRef = useRef<HTMLDivElement>(null);
  const scrollContainer = useRef<HTMLElement>(null);
  const listHeading = useRef<HTMLDivElement>(null);
  const collator = new Intl.Collator(locale === "zh-CN" ? "zh-CN-u-co-pinyin" : locale, { numeric: true, sensitivity: "base" });

  useEffect(() => {
    if (!isAiMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (aiMenuRef.current && !aiMenuRef.current.contains(event.target as Node)) setIsAiMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsAiMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [isAiMenuOpen]);
  const categoryById = new Map(categories.map((category) => [category.id, category]));
  const topDomainOptions = categories.filter((category) => !category.parent_id && categoryKind(category) === "domain");
  const categoryCounts = countCategoryProblems(tasks, categories);
  const sortedCategories = sortCategories(categories);
  const displayOrdered = sort === "manual" && !query.trim()
    ? (() => {
        const grouped = groupCategoriesByLayer(sortedCategories);
        return [
          ...grouped.domains.flatMap(({ category, children }) => [category, ...children]),
          ...grouped.orphanTopics,
          ...grouped.tracks,
        ];
      })()
    : sortedCategories;
  const matches = findCategories(displayOrdered, query, categoryLabel);
  const pageCount = Math.max(1, Math.ceil(matches.length / CATEGORIES_PER_PAGE));
  const currentPage = Math.min(page, pageCount);
  const firstIndex = (currentPage - 1) * CATEGORIES_PER_PAGE;
  const visibleCategories = matches.slice(firstIndex, firstIndex + CATEGORIES_PER_PAGE);
  const isPreview = sort !== "manual";

  function sortCategories(items: Category[]) {
    if (sort === "manual") return items;
    if (sort === "name" || sort === "name-desc") {
      const direction = sort === "name" ? 1 : -1;
      return [...items].sort((a, b) => direction * collator.compare(categoryLabel(a), categoryLabel(b)));
    }
    // Older records have no reliable creation date; keep them after dated categories.
    return items.map((category) => ({ category, time: creationTime(category) }))
      .sort((a, b) => {
        if (a.time === null) return b.time === null ? 0 : 1;
        if (b.time === null) return -1;
        return sort === "newest" ? b.time - a.time : a.time - b.time;
      })
      .map(({ category }) => category);
  }

  function turnPage(nextPage: number) {
    setPage(nextPage);
    listHeading.current?.focus({ preventScroll: true });
    scrollContainer.current?.scrollTo({ top: 0 });
  }

  async function createCategory(event: FormEvent) {
    event.preventDefault();
    setIsBusy(true);
    setError("");
    try {
      await api("/categories", {
        method: "POST",
        body: JSON.stringify({
          name: newName,
          kind: newKind,
          parent_id: newKind === "topic" ? (newParentId || null) : null,
        }),
      });
      setNewName("");
      await refresh();
      setMessage(t("分类已添加，可以在新增问题或题目详情中选择。"));
    } catch (error) { setError(errorMessage(error)); }
    finally { setIsBusy(false); }
  }

  async function saveOrder(categories: Category[]) {
    await saveCategoryOrder(categories.map(({ id }) => id));
    setSort("manual");
    setPage(1);
    setMessage(t("分类顺序已同步到题库和分类选择框。"));
  }

  async function applySortedOrder() {
    setIsBusy(true);
    setError("");
    try {
      await saveOrder(sortedCategories);
    } catch (error) { setError(errorMessage(error)); }
    finally { setIsBusy(false); }
  }

  function openAction(type: CategoryAction["type"], category: Category) {
    setChineseName(category.name_zh || (/\p{Script=Han}/u.test(category.name) ? category.name : ""));
    setEnglishName(category.name_en || (/\p{Script=Han}/u.test(category.name) ? "" : category.name));
    setEditKind(categoryKind(category));
    setEditParentId(category.parent_id || "");
    setTargetId(categories.find((item) => item.id !== category.id)?.id || "");
    setError("");
    setAction({ type, category });
  }

  async function applyAction(event: FormEvent) {
    event.preventDefault();
    if (!action) return;
    setIsBusy(true);
    setError("");
    try {
      const path = `/categories/${action.category.id}`;
      if (action.type === "rename") await api(path, { method: "PUT", body: JSON.stringify({
        name: chineseName.trim() || englishName.trim() || action.category.name,
        name_zh: chineseName.trim(),
        name_en: englishName.trim(),
        kind: editKind,
        parent_id: editKind === "topic" ? (editParentId || null) : null,
      }) });
      if (action.type === "delete") await api(path, { method: "DELETE" });
      if (action.type === "merge") await api(`${path}/merge`, { method: "POST", body: JSON.stringify({ target_id: targetId }) });
      setAction(null);
      await refresh();
      setMessage(action.type === "delete" ? t("分类已删除，其中的问题全部保留。") : action.type === "merge" ? t("分类已合并，题目关联已迁移。") : t("分类信息与层级已更新，题目关联已保留。"));
    } catch (error) { setError(errorMessage(error)); }
    finally { setIsBusy(false); }
  }

  const actionTitle = action ? { rename: t("编辑分类"), merge: t("合并分类"), delete: t("删除分类") }[action.type] : "";
  const hasChildren = action ? categories.some((item) => item.parent_id === action.category.id) : false;

  return <main className="library-scroll" ref={scrollContainer}><div className="category-content">
    <div className="page-heading"><h1>{t("分类管理")}</h1>
      {canManage && account?.role !== "member" && <div className="library-heading-actions">
        <div className="library-tools-menu" ref={aiMenuRef}>
          <button
            className="button"
            type="button"
            aria-haspopup="menu"
            aria-expanded={isAiMenuOpen}
            disabled={isLoading || isBusy}
            onClick={() => setIsAiMenuOpen((open) => !open)}
          >
            <Sparkles size={15} />{t("AI 整理")}<ChevronDown size={14} />
          </button>
          {isAiMenuOpen && <div className="library-tools-dropdown" role="menu">
            <button type="button" role="menuitem" onClick={() => { setIsAiMenuOpen(false); setIsWebAiOpen(true); }}>
              <Sparkles size={14} /><span>{t("Web AI 整理")}</span>
            </button>
            <button type="button" role="menuitem" onClick={() => { setIsAiMenuOpen(false); setIsAssigningProblems(true); }}>
              <Sparkles size={14} /><span>{locale === "zh-CN" ? "AI 归类未分类题目" : "AI assign categories"}</span>
            </button>
            <button type="button" role="menuitem" disabled={categories.length < 2} onClick={() => { setIsAiMenuOpen(false); setIsAiSorting(true); }}>
              <Sparkles size={14} /><span>{t("AI 排序分类")}</span>
            </button>
            <button type="button" role="menuitem" disabled={!categories.length} onClick={() => { setIsAiMenuOpen(false); setIsCleaning(true); }}>
              <FolderTree size={14} /><span>{t("AI 整理分类")}</span>
            </button>
          </div>}
        </div>
      </div>}
    </div>
    <ErrorNotice message={error || libraryError} onRetry={() => void refresh().catch(() => undefined)} />
    {message && <div className="success-notice" role="status"><Check size={16} />{t(message)}</div>}
    <section className="category-management-panel">{canManage && <form className="category-create-form" onSubmit={(event) => void createCategory(event)}><label htmlFor="category-name" className="form-label">{t("新增分类")}</label><div className="inline-form category-create-controls"><input id="category-name" className="field" value={newName} maxLength={60} required placeholder={t("例如：分布式训练、DFS、KV Cache")} disabled={isBusy} onChange={(event) => setNewName(event.target.value)} /><select className="field category-kind-select" aria-label={t("分类层级")} disabled={isBusy} value={newKind} onChange={(event) => { const next = event.target.value as CategoryKind; setNewKind(next); if (next !== "topic") setNewParentId(""); }}><option value="domain">{t("一级领域")}</option><option value="topic">{t("二级子类")}</option><option value="track">{t("来源专栏")}</option></select>{newKind === "topic" && <select className="field category-parent-select" aria-label={t("所属一级领域")} disabled={isBusy} value={newParentId} onChange={(event) => setNewParentId(event.target.value)}><option value="">{t("暂不挂父领域")}</option>{topDomainOptions.map((domain) => <option key={domain.id} value={domain.id}>{categoryLabel(domain)}</option>)}</select>}<button className="button button-primary" disabled={isBusy || !newName.trim() || isLoading || !!libraryError}><Plus size={17} />{t("添加分类")}</button></div></form>}
      <div className="category-management-toolbar" ref={listHeading} tabIndex={-1}>
        <CategorySearch query={query} onChange={(value) => { setQuery(value); setPage(1); }} />
        <select className="field category-sort" aria-label={t("分类排序")} disabled={isBusy} value={sort} onChange={(event) => { setSort(event.target.value as CategorySort); setPage(1); }}>
          <option value="manual">{t("手动顺序")}</option>
          <option value="name">{t("按名称 A–Z")}</option>
          <option value="name-desc">{t("按名称 Z–A")}</option>
          <option value="newest">{t("创建时间：最新优先")}</option>
          <option value="oldest">{t("创建时间：最早优先")}</option>
        </select>
        {canManage && <button type="button" className="button button-small" disabled={isLoading || isBusy || categories.length < 2} onClick={() => setIsReordering(true)}>
          <GripVertical size={16} aria-hidden="true" />{t("调整顺序")}
        </button>}
        {canManage && isPreview && <button type="button" className="button button-small button-primary" disabled={isBusy || hasSameCategoryOrder(sortedCategories, categories)} onClick={() => void applySortedOrder()}>
          {t("应用到题库")}
        </button>}
      </div>
      <div className="category-table-heading">
        <span>{t("{0} 个分类", matches.length)}</span>
        <span>{t(isPreview ? "这是排序预览。点「应用到题库」会保存所有分类的顺序。" : "题库和分类选择框使用此顺序。")}</span>
      </div>
      {isLoading && <div className="empty-state">{t("正在加载分类…")}</div>}
      {visibleCategories.map((category) => {
        const count = categoryCounts.get(category.id)?.total ?? 0;
        const kind = categoryKind(category);
        const parent = category.parent_id ? categoryById.get(category.parent_id) : undefined;
        const kindText = kind === "topic" ? t("二级子类") : kind === "track" ? t("来源专栏") : t("一级领域");
        return <div className={`category-management-row category-row-${kind} ${parent ? "is-child" : ""}`} key={category.id}>
          <div className="category-name">
            <div className="category-name-line">
              <span className={`category-layer-badge category-layer-badge-${kind}`}>{kindText}</span>
              <Link href={`/problems?category=${category.id}`}>{kind === "topic" ? `# ${categoryLabel(category)}` : categoryLabel(category)}</Link>
              <span className="backup-pill">{t("{0} 题", count)}</span>
              {parent && <span className="muted category-parent-crumb">↳ {categoryLabel(parent)}</span>}
            </div>
          </div>
          {canManage && <div className="category-row-actions"><button className="text-button" disabled={isBusy} onClick={() => openAction("rename", category)}><Pencil size={14} />{t("编辑")}</button><button className="text-button" disabled={isBusy || categories.length < 2} onClick={() => openAction("merge", category)}><Merge size={14} />{t("合并")}</button><button className="text-button danger" disabled={isBusy} onClick={() => openAction("delete", category)}><Trash2 size={14} />{t("删除")}</button></div>}
        </div>;
      })}
      {!isLoading && !categories.length && <div className="empty-state"><FolderTree size={30} /><h3>{t("建立你的第一个分类")}</h3><p>{t("没有分类的问题仍然会保存在“未分类”中。")}</p></div>}
      {!isLoading && !!categories.length && !matches.length && <div className="empty-state" role="status">{t("没有匹配的分类")}</div>}
      {!isLoading && <ListPagination
        label={t("分类分页")}
        summary={t("第 {0}–{1} 项，共 {2} 个分类", firstIndex + 1, firstIndex + visibleCategories.length, matches.length)}
        page={currentPage}
        pageCount={pageCount}
        onChange={turnPage}
      />}
    </section>
    <p className="category-help">{t("一个问题可以归入多个分类。删除分类只移除分类关联；失去全部分类的问题会显示在“未分类”。")}</p>
    {canManage && isWebAiOpen && <CategoryWebAiModal onClose={() => setIsWebAiOpen(false)} onApplied={async (result) => {
      setIsWebAiOpen(false);
      setPage(1);
      if (result.reordered) setSort("manual");
      await refresh();
      const createdCount = (result.created_domains?.length ?? 0) + (result.created_topics?.length ?? 0);
      const hierarchyCount = result.hierarchy_changes?.length ?? 0;
      const taggedCount = result.tagged_tasks ?? 0;
      setMessage(t(
        "分类整理完成：{0} → {1} 个分类（新建 {2}、层级归属 {3}、补充标签 {4} 题、合并 {5}、改名 {6}、删空类 {7}）。",
        result.before_count,
        result.after_count,
        createdCount,
        hierarchyCount,
        taggedCount,
        result.merges.length,
        result.renames.length,
        result.deleted_empty.length,
      ));
    }} />}
    {canManage && isReordering && <CategoryOrderEditor categories={categories} onClose={() => setIsReordering(false)} onSave={saveOrder} />}
    {canManage && isCleaning && <CategoryCleanup onClose={() => setIsCleaning(false)} onApplied={(result) => {
      setIsCleaning(false);
      setPage(1);
      if (result.ordered) setSort("manual");
      const details = result.renamed ? t("已合并 {0} 个重复分类，更新了 {1} 组双语名称。", result.merged, result.renamed) : "";
      setMessage([details, result.ordered && t("分类顺序已同步到题库和分类选择框。")].filter(Boolean).join(" "));
      void refresh().catch(() => undefined);
    }} />}
    {canManage && isAiSorting && <CategoryOrderAgent onClose={() => setIsAiSorting(false)} onApplied={async () => {
      await refresh();
      setPage(1);
      setSort("manual");
      setMessage(t("分类顺序已同步到题库和分类选择框。"));
    }} />}
    {canManage && isAssigningProblems && <ProblemCategoryAgent onClose={() => setIsAssigningProblems(false)} onApplied={async (result) => {
      await refresh();
      setMessage(locale === "zh-CN"
        ? `已为 ${result.updated} 道未分类题目分配分类${result.created_categories ? `（新增 ${result.created_categories} 个分类）` : ""}。`
        : `Assigned categories to ${result.updated} problem(s)${result.created_categories ? ` (${result.created_categories} new)` : ""}.`);
    }} />}
    {action && <Modal title={actionTitle} onClose={() => setAction(null)} isBusy={isBusy}><form className="form-stack" onSubmit={(event) => void applyAction(event)}>
      {action.type === "rename" && <>
        <label className="form-label">{t("中文名称")}<input className="field" maxLength={60} value={chineseName} disabled={isBusy} onChange={(event) => setChineseName(event.target.value)} /></label>
        <label className="form-label">{t("英文名称")}<input className="field" maxLength={60} value={englishName} disabled={isBusy} onChange={(event) => setEnglishName(event.target.value)} /></label>
        <label className="form-label">{t("层级类型")}<select className="field" value={editKind} disabled={isBusy} onChange={(event) => { const next = event.target.value as CategoryKind; setEditKind(next); if (next !== "topic") setEditParentId(""); }}>
          <option value="domain">{t("一级领域（主分类）")}</option>
          <option value="topic" disabled={hasChildren}>{t("二级子类（细分技法）")}</option>
          <option value="track" disabled={hasChildren}>{t("来源专栏（独立维度）")}</option>
        </select></label>
        {editKind === "topic" && <label className="form-label">{t("所属一级领域")}<select className="field" value={editParentId} disabled={isBusy} onChange={(event) => setEditParentId(event.target.value)}>
          <option value="">{t("暂不挂父领域")}</option>
          {topDomainOptions.filter((domain) => domain.id !== action.category.id).map((domain) => <option key={domain.id} value={domain.id}>{categoryLabel(domain)}</option>)}
        </select></label>}
      </>}
      {action.type === "merge" && <><p className="muted">{t("把“{0}”中的所有问题归入下方分类，然后移除原分类。题目和解法都会保留。", categoryLabel(action.category))}</p><label className="form-label">{t("合并到")}<select className="field" value={targetId} disabled={isBusy} onChange={(event) => setTargetId(event.target.value)}>{categories.filter((category) => category.id !== action.category.id).map((category) => <option value={category.id} key={category.id}>{categoryLabel(category)}</option>)}</select></label></>}
      {action.type === "delete" && <p className="muted">{t("确定删除“{0}”？其中的 {1} 个问题会保留；没有其他分类的问题将进入“未分类”。", categoryLabel(action.category), tasks.filter((task) => task.category_ids.includes(action.category.id)).length)}</p>}
      <ErrorNotice message={error} /><div className="modal-actions"><button type="button" className="button" disabled={isBusy} onClick={() => setAction(null)}>{t("取消")}</button><button className={`button ${action.type === "delete" ? "button-danger" : "button-primary"}`} disabled={isBusy || (action.type === "rename" && !chineseName.trim() && !englishName.trim())}>{isBusy ? t("处理中…") : action.type === "delete" ? t("删除分类") : action.type === "merge" ? t("确认合并") : t("保存名称")}</button></div>
    </form></Modal>}
  </div></main>;
}
