"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, Circle, FileCode2, FolderArchive, FolderKanban, FolderOpen, Layers, Pencil, Play, Plus, Search, Sparkles, Trash2, X } from "lucide-react";
import { api, apiResponse, errorMessage, type Library, problemTitle, STATUS_LABELS, type Category, type StudyPlan, type StudyPlanCategory, type StudyPlanInput, type Task } from "@/lib/api";
import { matchingCategoryIds } from "@/lib/categories";
import { useLanguage } from "@/lib/i18n";
import { localizedText } from "@/lib/localized-content";
import { studyPlanPath, studyProblemPath } from "@/lib/study-plans";
import { CompactCategoryFilter } from "./compact-category-filter";
import { StudyPlansEmptyIllustration } from "./empty-illustrations";
import { useLibrary } from "./library-provider";
import { DialogLoading, LoadingState } from "./loading-state";
import { DifficultyBadge, ErrorNotice, Modal } from "./ui";
import { CapsuleTabs, RadialProgressRing } from "./ui/haulix-widgets";

const ProjectExportModal = dynamic(
  () => import("./project-export-modal").then((module) => module.ProjectExportModal),
  { loading: DialogLoading },
);
const ProjectAssemblerModal = dynamic(
  () => import("./project-assembler-modal").then((module) => module.ProjectAssemblerModal),
  { loading: DialogLoading },
);

type PlanEntry = { task: Task; section: string; position: number };
const planGroups = [
  { category: "course", label: "专题课程", icon: Layers },
  { category: "personal", label: "个人题集", icon: FolderOpen },
] as const;

function planCoverSrc(plan: StudyPlan, index: number): string {
  const hay = `${plan.id} ${plan.title} ${plan.title_en ?? ""}`.toLowerCase();
  if (/(torchcode|架构|architecture|web|全栈|build)/.test(hay)) return "/covers/cover-architecture.jpg";
  if (/(cs336|system|系统|cuda|gpu|并行|kernel|flash|dist)/.test(hay)) return "/covers/cover-systems.jpg";
  if (/(transformer|attention|tensor|llm|算法|算子|pytorch|dl|ml)/.test(hay)) return "/covers/cover-tensors.jpg";
  return ["/covers/cover-tensors.jpg", "/covers/cover-systems.jpg", "/covers/cover-architecture.jpg"][index % 3];
}

function planEntries(plan: StudyPlan, tasksById: Map<string, Task>, locale: string, t: (message: string) => string) {
  return plan.items.flatMap((item, index) => {
    const task = tasksById.get(item.task_id);
    const section = item.section || item.section_en
      ? localizedText(locale, t, item.section, item.section_en, t("练习章节"))
      : "";
    return task ? [{ task, section, position: index + 1 }] : [];
  });
}

function StudyPlanEditor({ plan, tasks, categories, onClose, onSaved }: {
  plan?: StudyPlan; tasks: Task[]; categories: Category[]; onClose: () => void; onSaved: (plan: StudyPlan) => void;
}) {
  const { t, locale } = useLanguage();
  const [title, setTitle] = useState(plan?.title ?? "");
  const [titleEn, setTitleEn] = useState(plan?.title_en ?? "");
  const [description, setDescription] = useState(plan?.description ?? "");
  const [descriptionEn, setDescriptionEn] = useState(plan?.description_en ?? "");
  const [category, setCategory] = useState<StudyPlanCategory>(plan?.category ?? "personal");
  const [items, setItems] = useState<StudyPlanInput["items"]>(plan?.items ?? []);
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [targetSection, setTargetSection] = useState(() => plan?.items.at(-1)?.section ?? "");
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  const tasksById = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks]);
  const included = useMemo(() => new Set(items.map((item) => item.task_id)), [items]);
  const checkedSet = useMemo(() => new Set(checkedIds), [checkedIds]);
  const matchingTasks = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    const catIds = categoryFilter ? matchingCategoryIds(categories, categoryFilter) : null;
    return tasks.filter((task) => {
      if (included.has(task.id)) return false;
      if (catIds && !task.category_ids.some((id) => catIds.has(id))) return false;
      if (!q) return true;
      return `${task.problem_number} ${problemTitle(task, locale)} ${task.title_en ?? ""}`.toLocaleLowerCase().includes(q);
    });
  }, [tasks, included, query, categoryFilter, categories, locale]);

  function toggleCandidate(taskId: string) {
    setCheckedIds((prev) => (prev.includes(taskId) ? prev.filter((id) => id !== taskId) : [...prev, taskId]));
  }

  function addCheckedTasks() {
    if (!checkedIds.length) return;
    const sectionName = targetSection.trim() || items.at(-1)?.section || "";
    const remainingCapacity = Math.max(0, 500 - items.length);
    const additions = checkedIds
      .filter((id) => !included.has(id))
      .slice(0, remainingCapacity)
      .map((task_id) => ({ task_id, section: sectionName }));
    if (additions.length) setItems([...items, ...additions]);
    setCheckedIds([]);
  }

  function moveItem(index: number, step: number) {
    const order = [...items];
    const target = index + step;
    [order[index], order[target]] = [order[target], order[index]];
    setItems(order);
  }

  async function save() {
    if (isSaving) return;
    setIsSaving(true);
    setError("");
    try {
      const result = await api<StudyPlan>(plan ? studyPlanPath(plan.id) : "/study-plans", {
        method: plan ? "PUT" : "POST",
        body: JSON.stringify({
          title, description, items, category,
          title_en: titleEn.trim() || undefined,
          description_en: descriptionEn.trim() || undefined,
        }),
      });
      onSaved(result);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setIsSaving(false);
    }
  }

  return <Modal title={t(plan ? "编辑题集" : "新建题集")} onClose={onClose} wide isBusy={isSaving}>
    <form className="form-stack" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <fieldset className="form-stack" disabled={isSaving}>
        <div className="project-export-grid">
          <label className="form-label">{t("题集名称")}<input className="field" value={title} onChange={(event) => setTitle(event.target.value)} required maxLength={100} /></label>
          <label className="form-label">{t("题集分类")}<select className="field" value={category} onChange={(event) => setCategory(event.target.value as StudyPlanCategory)}>
            {planGroups.map((group) => <option key={group.category} value={group.category}>{t(group.label)}</option>)}
          </select></label>
        </div>
        <label className="form-label">{t("题集简介")}<textarea className="field" rows={2} value={description} onChange={(event) => setDescription(event.target.value)} maxLength={2000} /></label>
        {locale === "en" && <div className="project-export-grid">
          <label className="form-label">{t("英文标题（可选）")}<input className="field" value={titleEn} onChange={(event) => setTitleEn(event.target.value)} maxLength={100} /></label>
          <label className="form-label">{t("英文简介（可选）")}<input className="field" value={descriptionEn} onChange={(event) => setDescriptionEn(event.target.value)} maxLength={2000} /></label>
        </div>}

        <div className="study-batch-picker">
          <div className="study-batch-controls">
            <input className="field" type="search" aria-label={t("搜索题目")} placeholder={t("搜索题目…")} value={query}
              onChange={(event) => setQuery(event.target.value)} />
            <input className="field" aria-label={t("加入章节名")} placeholder={t("归入章节（可选）")} value={targetSection} maxLength={100}
              onChange={(event) => setTargetSection(event.target.value)} />
            <button type="button" className="button button-primary" disabled={!checkedIds.length || items.length >= 500} onClick={addCheckedTasks}>
              <Plus size={15} />{t("批量加入 ({0})", checkedIds.length)}
            </button>
          </div>
          <CompactCategoryFilter categories={categories} value={categoryFilter} onChange={setCategoryFilter} />
          <div className="study-batch-list">
            {matchingTasks.slice(0, 80).map((task) => {
              const isChecked = checkedSet.has(task.id);
              return (
                <label key={task.id} className={`project-task-row ${isChecked ? "is-checked" : ""}`}>
                  <input type="checkbox" checked={isChecked} onChange={() => toggleCandidate(task.id)} />
                  <span className="project-task-title">#{task.problem_number} {problemTitle(task, locale)}</span>
                  <DifficultyBadge difficulty={task.difficulty} />
                </label>
              );
            })}
            {!matchingTasks.length && <p className="muted project-task-empty">{t("没有可加入的匹配题目")}</p>}
          </div>
        </div>

        {!!items.length && <ol className="study-editor-items">
          {items.map((item, index) => {
            const task = tasksById.get(item.task_id);
            const name = task ? problemTitle(task, locale) : item.task_id;
            return <li key={item.task_id}>
              <strong>{index + 1}. {name}</strong>
              <input className="field" aria-label={t("第 {0} 题的章节", index + 1)} placeholder={t(locale === "en" ? "章节英文名（可选）" : "章节名（可选）")} value={locale === "en" ? (item.section_en ?? "") : item.section} maxLength={100}
                onChange={(event) => setItems(items.map((entry, position) => position === index ? (locale === "en" ? { ...entry, section_en: event.target.value } : { ...entry, section: event.target.value }) : entry))} />
              <div className="study-row-actions">
                <button type="button" className="icon-button" disabled={!index} aria-label={t("上移 {0}", name)} onClick={() => moveItem(index, -1)}><ArrowUp size={15} /></button>
                <button type="button" className="icon-button" disabled={index === items.length - 1} aria-label={t("下移 {0}", name)} onClick={() => moveItem(index, 1)}><ArrowDown size={15} /></button>
                <button type="button" className="icon-button" aria-label={t("移除 {0}", name)} onClick={() => setItems(items.filter((entry) => entry.task_id !== item.task_id))}><X size={15} /></button>
              </div>
            </li>;
          })}
        </ol>}
        <ErrorNotice message={error} />
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose}>{t("取消")}</button>
          <button type="submit" className="button button-primary" disabled={!title.trim()}>{t("保存")}</button>
        </div>
      </fieldset>
    </form>
  </Modal>;
}

export function StudyPlans({ id, initialLibrary = null }: { id?: string; initialLibrary?: Library | null }) {
  const { t, locale } = useLanguage();
  const router = useRouter();
  const {
    account,
    tasks: liveTasks,
    categories: liveCategories,
    study_plans: livePlans,
    error,
    isLoading: libraryLoading,
    refresh,
    seedLibrary,
  } = useLibrary();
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
  const plans = useMemo(
    () => (livePlans?.length || !libraryLoading ? (livePlans ?? []) : (initialLibrary?.study_plans ?? [])),
    [livePlans, libraryLoading, initialLibrary],
  );
  const isLoading = libraryLoading && !tasks.length && !plans.length;
  const [isEditing, setIsEditing] = useState(false);
  const [isExportingProject, setIsExportingProject] = useState(false);
  const [isAssemblingProject, setIsAssemblingProject] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [planQuery, setPlanQuery] = useState("");
  const [planFilter, setPlanFilter] = useState<"" | StudyPlanCategory>("");
  const canEdit = account?.role !== "guest";
  const planTitleOf = (item: StudyPlan) => localizedText(locale, t, item.title, item.title_en, t("未命名题集"));
  const planDescriptionOf = (item: StudyPlan) => localizedText(locale, t, item.description, item.description_en, item.description || item.description_en ? t("暂无英文简介") : "");
  const visiblePlans = useMemo(() => plans.filter((item) => item.category !== "daily"), [plans]);
  const plan = visiblePlans.find((item) => item.id === id);
  const tasksById = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks]);
  const normalizedPlanQuery = planQuery.trim().toLocaleLowerCase();
  const filteredPlans = useMemo(() => visiblePlans.filter((item) => {
    const category = item.category ?? "personal";
    if (planFilter && category !== planFilter) return false;
    if (!normalizedPlanQuery) return true;
    const itemTaskTitles = item.items.map((entry) => {
      const matched = tasksById.get(entry.task_id);
      return matched ? `${matched.title} ${matched.title_zh ?? ""} ${matched.title_en ?? ""}` : "";
    });
    const haystack = [item.title, item.title_en, item.description, item.description_en, ...itemTaskTitles]
      .filter(Boolean)
      .join(" ")
      .toLocaleLowerCase();
    return haystack.includes(normalizedPlanQuery);
  }), [visiblePlans, planFilter, normalizedPlanQuery, tasksById]);

  const focusPlan = useMemo(() => {
    if (!visiblePlans.length) return null;
    const scored = visiblePlans
      .map((item) => {
        const total = item.items.length;
        const solved = item.items.reduce(
          (count, entry) => count + (tasksById.get(entry.task_id)?.progress.status === "solved" ? 1 : 0),
          0,
        );
        const pct = total ? Math.round((solved / total) * 100) : 0;
        const inProgress = solved > 0 && solved < total;
        return { item, total, solved, pct, inProgress };
      })
      .filter((entry) => entry.total > 0);
    return scored.find((entry) => entry.inProgress) ?? scored.find((entry) => entry.solved < entry.total) ?? scored[0] ?? null;
  }, [visiblePlans, tasksById]);

  const entries = useMemo(() => (plan ? planEntries(plan, tasksById, locale, t) : []), [plan, tasksById, locale, t]);
  const planTitle = plan ? planTitleOf(plan) : undefined;
  const planDescription = plan ? planDescriptionOf(plan) : undefined;
  const next = entries.find(({ task }) => task.progress.status !== "solved");
  const solvedInPlan = entries.reduce((count, { task }) => count + (task.progress.status === "solved" ? 1 : 0), 0);
  const draftedInPlan = entries.reduce((count, { task }) => count + (task.progress.draft_updated_at ? 1 : 0), 0);
  const planProgressPct = entries.length ? Math.round((solvedInPlan / entries.length) * 100) : 0;

  const sections = useMemo(() => {
    const grouped: { title: string; entries: PlanEntry[] }[] = [];
    for (const entry of entries) {
      const section = grouped.at(-1);
      if (section?.title === entry.section) section.entries.push(entry);
      else grouped.push({ title: entry.section, entries: [entry] });
    }
    return grouped;
  }, [entries]);

  function onSaved(saved: StudyPlan) {
    setIsEditing(false);
    void refresh().then(() => router.push(studyPlanPath(saved.id))).catch((failure) => setActionError(errorMessage(failure)));
  }

  async function remove() {
    if (!plan) return;
    setIsBusy(true);
    setActionError("");
    try {
      await apiResponse(studyPlanPath(plan.id), { method: "DELETE" });
      setIsDeleting(false);
      router.replace("/study-plans");
      await refresh();
    } catch (failure) {
      setActionError(errorMessage(failure));
    } finally {
      setIsBusy(false);
    }
  }

  return <main className="study-workspace workspace-scroll" tabIndex={0}>
    {id && <Link className="text-button study-back" href="/study-plans"><ArrowLeft size={15} />{t("全部题集")}</Link>}
    <ErrorNotice message={error || (!isDeleting ? actionError : "")} onRetry={error ? () => void refresh().catch(() => undefined) : undefined} />
    {isLoading && <LoadingState />}
    {!id && !isLoading && <>
      <header className="study-heading">
        <div><h1>{t("题集")}</h1><p>{t("按主题和章节浏览练习，或任意组合题目组装本地实验项目。")}</p></div>
        {canEdit && <div className="study-heading-actions">
          <button type="button" className="button" onClick={() => setIsAssemblingProject(true)}><Sparkles size={15} />{t("Web AI 组装项目")}</button>
          <button type="button" className={visiblePlans.length > 0 ? "button button-primary" : "button"} onClick={() => setIsEditing(true)}><Plus size={16} />{t("新建题集")}</button>
        </div>}
      </header>
      {focusPlan && !planQuery.trim() && (
        <section className="study-focus-hero" aria-label={t("当前主线进度")}>
          <div className="study-focus-hero-main">
            <RadialProgressRing percent={focusPlan.pct} size={54} strokeWidth={4} />
            <div className="study-focus-hero-copy">
              <span className="study-focus-kicker">
                {focusPlan.inProgress ? t("继续当前题集") : t("推荐优先题集")}
              </span>
              <h2>{planTitleOf(focusPlan.item)}</h2>
              <p>
                {t("已完成 {0} / {1} 题", focusPlan.solved, focusPlan.total)}
                {planDescriptionOf(focusPlan.item) ? ` · ${planDescriptionOf(focusPlan.item)}` : ""}
              </p>
            </div>
          </div>
          <Link className="button button-primary" href={studyPlanPath(focusPlan.item.id)}>
            <Play size={14} />
            {focusPlan.inProgress ? t("继续练习") : t("开始题集")}
          </Link>
        </section>
      )}
      {visiblePlans.length > 0 && <div className="study-toolbar" role="search">
        <label className="search-field study-search-field">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            aria-label={locale === "zh-CN" ? "搜索题集名称或包含题目" : "Search study plans or problems"}
            placeholder={locale === "zh-CN" ? "搜索题集名称或包含题目…" : "Search plans or included problems…"}
            value={planQuery}
            onChange={(event) => setPlanQuery(event.target.value)}
          />
          {planQuery && <button type="button" className="icon-button" aria-label={locale === "zh-CN" ? "清空搜索" : "Clear search"} onClick={() => setPlanQuery("")}><X size={14} /></button>}
        </label>
        <CapsuleTabs
          layoutId="study-filter-tabs"
          className="study-filter-pills"
          ariaLabel={locale === "zh-CN" ? "按分组筛选题集" : "Filter plan group"}
          value={planFilter}
          onChange={(next) => setPlanFilter(next as "" | StudyPlanCategory)}
          options={[
            { value: "", label: locale === "zh-CN" ? "全部" : "All", count: visiblePlans.length },
            ...planGroups
              .map(({ category, label }) => ({
                value: category,
                label: t(label),
                count: visiblePlans.filter((item) => (item.category ?? "personal") === category).length,
              }))
              .filter((opt) => opt.count > 0),
          ]}
        />
      </div>}
      {planGroups.map(({ category, label, icon: Icon }) => {
        const groupPlans = filteredPlans.filter((item) => (item.category ?? "personal") === category);
        if (!groupPlans.length) return null;
        return <section className="study-group" key={category} aria-labelledby={`study-group-${category}`}>
          <div className="study-group-header">
            <h2 id={`study-group-${category}`}>{t(label)} <span>({groupPlans.length})</span></h2>
          </div>
          <div className="study-card-grid">{groupPlans.map((item, planIdx) => {
            const totalCount = item.items.length;
            const solvedCount = item.items.reduce(
              (count, entry) => count + (tasksById.get(entry.task_id)?.progress.status === "solved" ? 1 : 0),
              0,
            );
            const progressPercent = totalCount ? Math.round((solvedCount / totalCount) * 100) : 0;
            // Show bespoke generated artwork ONLY on Featured Courses (专题课程) so flagship courses stand apart
            // cleanly from compact personal sets without copy-pasted repetition.
            const showCover = category === "course";
            const coverSrc = showCover ? planCoverSrc(item, planIdx) : "";
            return <Link className={`study-card ${showCover ? "has-cover" : ""}`} key={item.id} href={studyPlanPath(item.id)}>
              {showCover ? (
                <div className="study-card-cover">
                  <Image src={coverSrc} alt="" width={960} height={540} unoptimized />
                  <div className="study-card-cover-overlay">
                    <span className="study-card-emblem"><Icon size={16} /></span>
                    <RadialProgressRing percent={progressPercent} size={44} strokeWidth={3.5} />
                  </div>
                </div>
              ) : (
                <div className="study-card-top">
                  <span className="study-card-emblem"><Icon size={17} /></span>
                  <div className="study-card-top-right">
                    <RadialProgressRing percent={progressPercent} size={44} strokeWidth={3.5} />
                  </div>
                </div>
              )}
              <div className={showCover ? "study-card-inner" : "study-card-plain-inner"}>
                <div className="study-card-body"><h3>{planTitleOf(item)}</h3><p>{planDescriptionOf(item)}</p></div>
                <div className="study-card-footer">
                  <div className="study-card-footer-row">
                    <span className="study-card-progress-text">
                      {solvedCount === totalCount && totalCount > 0
                        ? t("{0} / {1} 已完成", solvedCount, totalCount)
                        : t("{0} / {1} 题", solvedCount, totalCount)}
                    </span>
                    <ArrowRight size={15} className="study-card-arrow" />
                  </div>
                  <div className="study-card-bar" aria-hidden="true">
                    <div className={`study-card-bar-fill${solvedCount === totalCount && totalCount > 0 ? " is-complete" : ""}`} style={{ width: `${progressPercent}%` }} />
                  </div>
                </div>
              </div>
            </Link>;
          })}</div>
        </section>;
      })}
      {visiblePlans.length > 0 && !filteredPlans.length && <p className="study-empty" role="status">{locale === "zh-CN" ? "没有匹配的题集，换个关键词试试。" : "No matching study plans found."}</p>}
      {!visiblePlans.length && !error && (
        <div className="tc-empty-card" role="status">
          <StudyPlansEmptyIllustration />
          <h2>{t("创建你的第一个题集")}</h2>
          <p>{t("按主题或课程章节把相关练习题串成清晰路线，系统追踪进度并一键组装本地项目。")}</p>
          <div className="tc-empty-card-actions">
            {canEdit && (
              <button type="button" className="button button-primary" onClick={() => setIsEditing(true)}>
                <Plus size={15} />
                {t("新建题集")}
              </button>
            )}
            <Link className="button" href="/problems">
              {t("浏览全量题库")}
            </Link>
          </div>
        </div>
      )}
    </>}
    {id && !isLoading && !plan && !error && <p className="study-empty">{t("题集不存在，可能已被删除")}</p>}
    {plan && <div className="study-layout">
      <aside className="study-summary">
        <span className="study-emblem"><Layers size={26} /></span>
        <h1>{planTitle}</h1>
        {planDescription && <p>{planDescription}</p>}
        {entries.length > 0 && (
          <div className="study-summary-progress">
            <div className="study-summary-stats">
              <span>{t("{0} / {1} 已完成", solvedInPlan, entries.length)}</span>
              <span>{t("{0} 份草稿", draftedInPlan)}</span>
            </div>
            <div className="study-card-bar" aria-hidden="true">
              <div className={`study-card-bar-fill${solvedInPlan === entries.length ? " is-complete" : ""}`} style={{ width: `${planProgressPct}%` }} />
            </div>
          </div>
        )}
        <div className="study-summary-actions">
          {entries.length > 0 && <Link className="button button-primary" href={studyProblemPath((next ?? entries[0]).task.id, studyPlanPath(plan.id))}>
            <Play size={16} />{t(!next ? "复习题集" : entries.some(({ task }) => task.progress.status !== "todo") ? "继续练习" : "开始练习")}
          </Link>}
          {canEdit && entries.length > 0 && (
            <>
              <button type="button" className="button study-export-button" onClick={() => setIsAssemblingProject(true)}>
                <FolderKanban size={16} />{t("Web AI 组装入项目库")}
              </button>
              <button type="button" className="button" style={{ justifyContent: "center", width: "100%" }} onClick={() => setIsExportingProject(true)}>
                <FolderArchive size={15} />{t("直接导出原始模块 (.zip)")}
              </button>
            </>
          )}
        </div>
        {canEdit && <div className="study-row-actions">
          <button type="button" className="button button-small" onClick={() => setIsEditing(true)}><Pencil size={15} />{t("编辑题集")}</button>
          <button type="button" className="icon-button danger" aria-label={t("删除题集")} title={t("删除题集")}
            onClick={() => { setActionError(""); setIsDeleting(true); }}><Trash2 size={15} /></button>
        </div>}
      </aside>
      <div className="study-outline">
        {!entries.length && <p className="study-empty">{t("这个题集还没有题目。")}</p>}
        {sections.map((section) => {
          const sectionSolved = section.entries.reduce((acc, item) => acc + (item.task.progress.status === "solved" ? 1 : 0), 0);
          return <section className="study-section" key={section.entries[0].task.id}>
            <h2>
              {section.title || t(sections.length > 1 ? "其他练习" : "练习题目")}
              <span>{t("{0} / {1} 完成", sectionSolved, section.entries.length)}</span>
            </h2>
            <ol start={section.entries[0].position}>
              {section.entries.map(({ task, position }) => <li key={task.id}>
                <Link href={studyProblemPath(task.id, studyPlanPath(plan.id))}>
                  <span className={`study-status study-status-${task.progress.status}`} title={t(STATUS_LABELS[task.progress.status])}>
                    <span className="visually-hidden">{t(STATUS_LABELS[task.progress.status])}</span>
                    {task.progress.status === "solved" ? <Check size={15} /> : <Circle size={15} />}
                  </span>
                  <span className="study-task-position">{position}.</span>
                  <strong>{problemTitle(task, locale)}</strong>
                  <span className="study-task-meta">
                    {Boolean(task.progress.draft_updated_at) && (
                      <span className="study-code-pill is-draft" title={t("已保存个人代码草稿")}>
                        <FileCode2 size={11} />{t("草稿")}
                      </span>
                    )}
                    <DifficultyBadge difficulty={task.difficulty} />
                  </span>
                  <ArrowRight className="study-task-arrow" size={16} />
                </Link>
              </li>)}
            </ol>
          </section>;
        })}
      </div>
    </div>}
    {isEditing && <StudyPlanEditor plan={plan} tasks={tasks} categories={categories} onClose={() => setIsEditing(false)} onSaved={onSaved} />}
    {isExportingProject && <ProjectExportModal plan={plan} tasks={tasks} categories={categories} onClose={() => setIsExportingProject(false)} />}
    {isAssemblingProject && (
      <ProjectAssemblerModal
        initialPlan={plan}
        tasks={tasks}
        categories={categories}
        plans={plans}
        onClose={() => setIsAssemblingProject(false)}
        onSaved={() => {
          setIsAssemblingProject(false);
          router.push("/projects");
        }}
      />
    )}
    {isDeleting && plan && <Modal title={t("删除题集")} onClose={() => setIsDeleting(false)} isBusy={isBusy}>
      <p>{t("确定删除「{0}」？其中的题目和练习进度仍可在题库查看。", planTitle)}</p>
      <ErrorNotice message={actionError} />
      <div className="modal-actions">
        <button type="button" className="button" onClick={() => setIsDeleting(false)} disabled={isBusy}>{t("取消")}</button>
        <button type="button" className="button button-danger" onClick={() => void remove()} disabled={isBusy}>{t("删除")}</button>
      </div>
    </Modal>}
  </main>;
}
