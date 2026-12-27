"use client";

import "@/app/library-modals.css";
import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, FolderKanban, FolderOpen, Layers, ListChecks, Newspaper, Search } from "lucide-react";
import { api, errorMessage, problemTitle, type Category, type StudyPlan, type Task } from "@/lib/api";
import { categoryKind, groupCategoriesByLayer } from "@/lib/categories";
import { useLanguage } from "@/lib/i18n";
import type { SavedProject } from "@/lib/project-helpers";
import { ErrorNotice, Modal } from "./ui";

export type BackupTaskSummary = {
  id: string;
  title: string;
  title_en?: string;
  problem_number?: number | null;
  difficulty?: string;
};

export type BackupPayload = {
  version: 1;
  exported_at: string;
  next_problem_number?: number | null;
  task_ids: string[];
  custom_tasks: BackupTaskSummary[];
  categories: { id: string; name: string }[];
  task_categories: { task_id: string; category_id: string }[];
  progress: Record<string, unknown>;
  task_titles?: Record<string, unknown>;
  learning_reviews?: { task_id: string }[];
  study_plans?: { id: string; items: { task_id: string }[] }[];
  images?: { id: string; content_type: string; content: string }[];
};

export type BackupRestoreResult = {
  tasks: number;
  added?: number;
  replaced?: number;
  skipped?: number;
  categories: number;
  progress: number;
};

type ExportTab = "projects" | "plans" | "categories" | "problems";

const PLAN_CATEGORY_LABELS: Record<string, string> = {
  personal: "个人题集",
  course: "专题课程",
};

function downloadBackupFile(data: unknown, fileName: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function sliceBackupForSelection(backup: BackupPayload, selectedCustomIds: Set<string>, includeBuiltinRecords: boolean): BackupPayload {
  const customIdSet = new Set(backup.custom_tasks.map((task) => task.id));
  const keepTaskId = (taskId: string) => (
    customIdSet.has(taskId) ? selectedCustomIds.has(taskId) : includeBuiltinRecords
  );
  const customTasks = backup.custom_tasks.filter((task) => selectedCustomIds.has(task.id));
  const taskCategories = backup.task_categories.filter((entry) => keepTaskId(entry.task_id));
  const usedCategoryIds = new Set(taskCategories.map((entry) => entry.category_id));
  const categories = backup.categories.filter((category) => usedCategoryIds.has(category.id));
  const progress = Object.fromEntries(
    Object.entries(backup.progress || {}).filter(([taskId]) => keepTaskId(taskId)),
  );
  const taskTitles = Object.fromEntries(
    Object.entries(backup.task_titles || {}).filter(([taskId]) => keepTaskId(taskId)),
  );
  const learningReviews = (backup.learning_reviews || []).filter((review) => keepTaskId(review.task_id));
  const studyPlans = (backup.study_plans || []).filter(
    (plan) => plan.items.length > 0 && plan.items.every((item) => keepTaskId(item.task_id)),
  );
  const taskIds = (backup.task_ids || []).filter(keepTaskId);
  return {
    ...backup,
    task_ids: taskIds,
    custom_tasks: customTasks,
    categories,
    task_categories: taskCategories,
    progress,
    task_titles: taskTitles,
    learning_reviews: learningReviews,
    study_plans: studyPlans,
  };
}

function countSelectedInGroup(taskIds: string[], selectedIds: Set<string>): number {
  let count = 0;
  for (const id of taskIds) {
    if (selectedIds.has(id)) count += 1;
  }
  return count;
}

export function BackupExportModal({
  tasks,
  categories,
  studyPlans,
  onClose,
  onExported,
}: {
  tasks: Task[];
  categories: Category[];
  studyPlans: StudyPlan[];
  onClose: () => void;
  onExported: (message: string) => void;
}) {
  const { t, locale, categoryLabel } = useLanguage();
  const [mode, setMode] = useState<"selected" | "all">("selected");
  const [exportFormat, setExportFormat] = useState<"backup" | "pack">("backup");
  const [activeTab, setActiveTab] = useState<ExportTab>(studyPlans.length ? "plans" : "categories");
  const [sourceFilter, setSourceFilter] = useState<"custom" | "all">("custom");
  const [searchText, setSearchText] = useState("");
  const [showSelectedOnly, setShowSelectedOnly] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [projects, setProjects] = useState<SavedProject[]>([]);
  const [isLoadingProjects, setIsLoadingProjects] = useState(true);
  const [expandedProjectIds, setExpandedProjectIds] = useState<Set<string>>(() => new Set());
  const [isExporting, setIsExporting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    api<{ projects: SavedProject[] }>("/projects", { signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted) {
          setProjects(res.projects ?? []);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!controller.signal.aborted) setIsLoadingProjects(false);
      });
    return () => controller.abort();
  }, []);

  const taskById = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks]);

  const customTaskCount = useMemo(() => tasks.filter((task) => task.source === "custom").length, [tasks]);
  const categoryNameById = useMemo(
    () => new Map(categories.map((category) => [category.id, categoryLabel(category)])),
    [categories, categoryLabel],
  );
  const sourceTasks = useMemo(
    () => tasks.filter((task) => sourceFilter === "all" || task.source === "custom"),
    [tasks, sourceFilter],
  );
  const sourceTaskIdSet = useMemo(() => new Set(sourceTasks.map((task) => task.id)), [sourceTasks]);

  const taskIdsByCategory = useMemo(() => {
    const parentByChild = new Map<string, string>();
    const validIds = new Set(categories.map((category) => category.id));
    for (const category of categories) {
      if (category.parent_id && validIds.has(category.parent_id)) {
        parentByChild.set(category.id, category.parent_id);
      }
    }
    const map = new Map<string, Set<string>>();
    for (const task of sourceTasks) {
      for (const categoryId of task.category_ids) {
        const direct = map.get(categoryId) ?? new Set<string>();
        direct.add(task.id);
        map.set(categoryId, direct);
        const parentId = parentByChild.get(categoryId);
        if (parentId) {
          const parentSet = map.get(parentId) ?? new Set<string>();
          parentSet.add(task.id);
          map.set(parentId, parentSet);
        }
      }
    }
    const result = new Map<string, string[]>();
    for (const [key, set] of map.entries()) result.set(key, Array.from(set));
    return result;
  }, [sourceTasks, categories]);

  const normalizedQuery = searchText.trim().toLocaleLowerCase();

  const matchingProjectsAll = useMemo(() => {
    return projects
      .map((project) => {
        const modules = project.modules
          .filter((mod) => sourceTaskIdSet.has(mod.task_id))
          .map((mod) => {
            const task = taskById.get(mod.task_id);
            const label = task
              ? problemTitle(task, locale)
              : ((locale !== "zh-CN" && mod.title_en) || mod.title || mod.role || mod.module);
            return {
              taskId: mod.task_id,
              problemNumber: task?.problem_number ?? null,
              label,
              isCustom: task?.source === "custom",
            };
          });
        const uniqueIds = Array.from(new Set(modules.map((m) => m.taskId)));
        return { project, modules, taskIds: uniqueIds };
      })
      .filter(({ taskIds }) => taskIds.length > 0);
  }, [projects, sourceTaskIdSet, taskById, locale]);

  const visibleProjects = useMemo(() => {
    if (!normalizedQuery) return matchingProjectsAll;
    return matchingProjectsAll.filter(({ project, modules }) => {
      const hay = `${project.title} ${project.slug} ${modules.map((m) => `${m.problemNumber ?? ""} ${m.label}`).join(" ")}`.toLocaleLowerCase();
      return hay.includes(normalizedQuery);
    });
  }, [matchingProjectsAll, normalizedQuery]);

  function toggleProjectExpanded(projectId: string) {
    setExpandedProjectIds((previous) => {
      const next = new Set(previous);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      return next;
    });
  }

  const visiblePlans = useMemo(() => {
    return studyPlans
      .map((plan) => {
        const matchingIds = plan.items
          .map((item) => item.task_id)
          .filter((id) => sourceTaskIdSet.has(id));
        const title = (locale === "en" ? plan.title_en : plan.title) || plan.title;
        return { plan, title, taskIds: matchingIds };
      })
      .filter(({ taskIds, title, plan }) => {
        if (!taskIds.length) return false;
        if (!normalizedQuery) return true;
        return `${title} ${plan.title}`.toLocaleLowerCase().includes(normalizedQuery);
      });
  }, [studyPlans, sourceTaskIdSet, locale, normalizedQuery]);

  const visibleCategories = useMemo(() => {
    const grouped = groupCategoriesByLayer(categories);
    const ordered = [
      ...grouped.domains.flatMap(({ category, children }) => [category, ...children]),
      ...grouped.orphanTopics,
      ...grouped.tracks,
    ];
    return ordered
      .map((category) => ({
        category,
        kind: categoryKind(category),
        label: categoryLabel(category),
        taskIds: taskIdsByCategory.get(category.id) ?? [],
      }))
      .filter(({ taskIds, label, category }) => {
        if (!taskIds.length) return false;
        if (!normalizedQuery) return true;
        return `${label} ${category.name}`.toLocaleLowerCase().includes(normalizedQuery);
      });
  }, [categories, categoryLabel, taskIdsByCategory, normalizedQuery]);

  const visibleTasks = useMemo(() => {
    return sourceTasks.filter((task) => {
      if (showSelectedOnly && !selectedIds.has(task.id)) return false;
      if (!normalizedQuery) return true;
      const label = `#${task.problem_number} ${problemTitle(task, locale)} ${task.title}`.toLocaleLowerCase();
      return label.includes(normalizedQuery);
    });
  }, [sourceTasks, showSelectedOnly, selectedIds, normalizedQuery, locale]);

  function toggleTask(taskId: string) {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  }

  function toggleTaskGroup(groupTaskIds: string[]) {
    if (!groupTaskIds.length) return;
    setSelectedIds((previous) => {
      const next = new Set(previous);
      const isAllSelected = groupTaskIds.every((id) => next.has(id));
      for (const id of groupTaskIds) {
        if (isAllSelected) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  }

  function selectAllCurrentTab() {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (activeTab === "projects") {
        for (const entry of visibleProjects) {
          for (const id of entry.taskIds) next.add(id);
        }
        return next;
      }
      if (activeTab === "plans") {
        for (const entry of visiblePlans) {
          for (const id of entry.taskIds) next.add(id);
        }
        return next;
      }
      if (activeTab === "categories") {
        for (const entry of visibleCategories) {
          for (const id of entry.taskIds) next.add(id);
        }
        return next;
      }
      for (const task of visibleTasks) next.add(task.id);
      return next;
    });
  }

  function switchTab(nextTab: ExportTab) {
    setActiveTab(nextTab);
    setSearchText("");
  }

  async function confirmExport() {
    setIsExporting(true);
    setError("");
    const dateStamp = new Date().toISOString().slice(0, 10);
    try {
      if (mode === "all") {
        const data = await api("/library/backup");
        downloadBackupFile(data, `torchcode-backup-${dateStamp}.json`);
        onExported(t("备份已导出，包含自建问题、分类、完成状态、个人解法和代码草稿。"));
        return;
      }
      const chosen = Array.from(selectedIds);
      if (exportFormat === "pack") {
        const packData = await api("/library/export-pack", {
          method: "POST",
          body: JSON.stringify({ task_ids: chosen }),
        });
        downloadBackupFile(packData, `torchcode-pack-selected-${chosen.length}-${dateStamp}.json`);
        onExported(t("已导出 {0} 道自建题为可编辑题包 JSON（已内置原题 target_id，改写后可直接原地替换）。", chosen.length));
        return;
      }
      const data = await api("/library/backup", {
        method: "POST",
        body: JSON.stringify({ task_ids: chosen }),
      });
      downloadBackupFile(data, `torchcode-backup-selected-${chosen.length}-${dateStamp}.json`);
      onExported(t("已导出所选 {0} 道题目的备份。", chosen.length));
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setIsExporting(false);
    }
  }

  const searchPlaceholder = activeTab === "projects"
    ? t("搜索项目名称或模块…")
    : activeTab === "plans"
      ? t("搜索题集名称…")
      : (activeTab === "categories" ? t("搜索分类名称…") : t("搜索题号或标题…"));
  const isConfirmDisabled = isExporting || (mode === "selected" && selectedIds.size === 0);

  return <Modal title={t("导出备份")} onClose={onClose} isBusy={isExporting} wide>
    <div className="backup-dialog-body">
      <div className="backup-header-row">
        <div className="backup-segmented" role="tablist" aria-label={t("导出范围")}>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "selected"}
            className={`backup-segmented-btn${mode === "selected" ? " is-active" : ""}`}
            onClick={() => setMode("selected")}
          >{t("选择题目导出")}</button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "all"}
            className={`backup-segmented-btn${mode === "all" ? " is-active" : ""}`}
            onClick={() => setMode("all")}
          >{t("全部导出（完整备份）")}</button>
        </div>
        {mode === "selected" && <div className="backup-segmented backup-source-toggle" role="group" aria-label={t("题目来源")}>
          <button
            type="button"
            className={`backup-segmented-btn${sourceFilter === "custom" ? " is-active" : ""}`}
            onClick={() => setSourceFilter("custom")}
          >{t("仅自建题")}</button>
          <button
            type="button"
            className={`backup-segmented-btn${sourceFilter === "all" ? " is-active" : ""}`}
            onClick={() => setSourceFilter("all")}
          >{t("全部题目")}</button>
        </div>}
      </div>

      {mode === "all" && <div className="backup-summary-card">
        <p className="backup-summary-title">{t("完整备份将包含你的全部题库数据")}</p>
        <div className="backup-summary-stats">
          <span><strong>{customTaskCount}</strong> {t("道自建题")}</span>
          <span><strong>{categories.length}</strong> {t("个分类")}</span>
          <span><strong>{studyPlans.length}</strong> {t("个题集")}</span>
        </div>
        <p className="muted">{t("同时保留全部内置与自建题目的完成状态、个人解法、学习回顾和代码草稿。")}</p>
      </div>}

      {mode === "selected" && <>
        <div className="backup-picker-bar">
          <div className="backup-tabs" role="tablist" aria-label={t("选择方式")}>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "projects"}
              className={`backup-tab-btn${activeTab === "projects" ? " is-active" : ""}`}
              onClick={() => switchTab("projects")}
            >
              <FolderKanban size={14} aria-hidden="true" />
              <span>{t("按项目")}</span>
              <span className="backup-tab-count">{matchingProjectsAll.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "plans"}
              className={`backup-tab-btn${activeTab === "plans" ? " is-active" : ""}`}
              onClick={() => switchTab("plans")}
            >
              <FolderOpen size={14} aria-hidden="true" />
              <span>{t("按题集")}</span>
              <span className="backup-tab-count">{studyPlans.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "categories"}
              className={`backup-tab-btn${activeTab === "categories" ? " is-active" : ""}`}
              onClick={() => switchTab("categories")}
            >
              <Layers size={14} aria-hidden="true" />
              <span>{t("按分类")}</span>
              <span className="backup-tab-count">{taskIdsByCategory.size}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "problems"}
              className={`backup-tab-btn${activeTab === "problems" ? " is-active" : ""}`}
              onClick={() => switchTab("problems")}
            >
              <ListChecks size={14} aria-hidden="true" />
              <span>{t("按单题")}</span>
              <span className="backup-tab-count">{sourceTasks.length}</span>
            </button>
          </div>
          <div className="backup-search-box">
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
              placeholder={searchPlaceholder}
            />
          </div>
        </div>

        {activeTab === "projects" && <div className="backup-scroll-panel">
          {visibleProjects.map(({ project, modules, taskIds }) => {
            const picked = countSelectedInGroup(taskIds, selectedIds);
            const isFull = picked === taskIds.length;
            const isPartial = picked > 0 && !isFull;
            const isExpanded = expandedProjectIds.has(project.id) || Boolean(normalizedQuery);
            return (
              <div key={project.id} className="backup-project-group">
                <div className={`backup-list-row backup-project-head${isFull ? " is-selected" : ""}`}>
                  <input
                    type="checkbox"
                    aria-label={t("选择整个项目：{0}", project.title)}
                    checked={isFull}
                    ref={(input) => { if (input) input.indeterminate = isPartial; }}
                    onChange={() => toggleTaskGroup(taskIds)}
                  />
                  <button
                    type="button"
                    className="backup-project-expand"
                    aria-expanded={isExpanded}
                    onClick={() => toggleProjectExpanded(project.id)}
                  >
                    {isExpanded
                      ? <ChevronDown size={14} className="backup-row-icon" aria-hidden="true" />
                      : <ChevronRight size={14} className="backup-row-icon" aria-hidden="true" />}
                    <FolderKanban size={14} className="backup-row-icon" aria-hidden="true" />
                    <span className="backup-task-title">{project.title}</span>
                    <code className="backup-pill backup-project-slug">{project.slug}/</code>
                    <span className={`backup-count-badge${picked > 0 ? " is-highlight" : ""}`}>
                      {picked > 0 ? `${picked} / ${taskIds.length}` : t("{0} 题", taskIds.length)}
                    </span>
                  </button>
                </div>
                {isExpanded && (
                  <div className="backup-project-modules">
                    {modules.map((mod, idx) => {
                      const isChecked = selectedIds.has(mod.taskId);
                      return (
                        <label
                          key={`${project.id}-${mod.taskId}`}
                          className={`backup-list-row backup-project-subrow${isChecked ? " is-selected" : ""}`}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleTask(mod.taskId)}
                          />
                          <span className="backup-task-number">
                            {mod.problemNumber ? `#${mod.problemNumber}` : String(idx + 1).padStart(2, "0")}
                          </span>
                          <span className="backup-task-title">{mod.label}</span>
                          <span className="muted backup-task-tag">{mod.isCustom ? t("自建") : t("内置")}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
          {!visibleProjects.length && (
            <p className="muted backup-empty">
              {isLoadingProjects ? t("正在读取项目列表…") : t("没有匹配的项目。")}
            </p>
          )}
        </div>}

        {activeTab === "plans" && <div className="backup-scroll-panel">
          {visiblePlans.map(({ plan, title, taskIds }) => {
            const picked = countSelectedInGroup(taskIds, selectedIds);
            const isFull = picked === taskIds.length;
            const isPartial = picked > 0 && !isFull;
            const badge = PLAN_CATEGORY_LABELS[plan.category || "personal"] || "个人题集";
            return <label key={plan.id} className={`backup-list-row${isFull ? " is-selected" : ""}`}>
              <input
                type="checkbox"
                checked={isFull}
                ref={(input) => { if (input) input.indeterminate = isPartial; }}
                onChange={() => toggleTaskGroup(taskIds)}
              />
              {plan.category === "daily"
                ? <Newspaper size={14} className="backup-row-icon" aria-hidden="true" />
                : <FolderOpen size={14} className="backup-row-icon" aria-hidden="true" />}
              <span className="backup-task-title">{title}</span>
              <span className="backup-pill">{t(badge)}</span>
              <span className={`backup-count-badge${picked > 0 ? " is-highlight" : ""}`}>
                {picked > 0 ? `${picked} / ${taskIds.length}` : t("{0} 题", taskIds.length)}
              </span>
            </label>;
          })}
          {!visiblePlans.length && <p className="muted backup-empty">{t("没有匹配的题集。")}</p>}
        </div>}

        {activeTab === "categories" && <div className="backup-scroll-panel backup-category-grid">
          {visibleCategories.map(({ category, kind, label, taskIds }) => {
            const picked = countSelectedInGroup(taskIds, selectedIds);
            const isFull = picked === taskIds.length;
            const isPartial = picked > 0 && !isFull;
            return <label key={category.id} className={`backup-category-tile backup-category-tile-${kind}${isFull ? " is-selected" : (isPartial ? " is-partial" : "")}`}>
              <input
                type="checkbox"
                checked={isFull}
                ref={(input) => { if (input) input.indeterminate = isPartial; }}
                onChange={() => toggleTaskGroup(taskIds)}
              />
              <span className="backup-task-title">{kind === "topic" ? `# ${label}` : label}</span>
              <span className={`backup-count-badge${picked > 0 ? " is-highlight" : ""}`}>
                {picked > 0 ? `${picked}/${taskIds.length}` : taskIds.length}
              </span>
            </label>;
          })}
          {!visibleCategories.length && <p className="muted backup-empty">{t("没有匹配的分类。")}</p>}
        </div>}

        {activeTab === "problems" && <div className="backup-scroll-panel">
          {visibleTasks.map((task) => {
            const isChecked = selectedIds.has(task.id);
            const firstCategory = task.category_ids.map((id) => categoryNameById.get(id)).find(Boolean);
            return <label key={task.id} className={`backup-list-row${isChecked ? " is-selected" : ""}`}>
              <input type="checkbox" checked={isChecked} onChange={() => toggleTask(task.id)} />
              <span className="backup-task-number">#{task.problem_number}</span>
              <span className="backup-task-title">{problemTitle(task, locale)}</span>
              {firstCategory && <span className="backup-pill">{firstCategory}</span>}
              <span className="muted backup-task-tag">{task.source === "custom" ? t("自建") : t("内置")}</span>
            </label>;
          })}
          {!visibleTasks.length && <p className="muted backup-empty">{t("没有匹配的题目。")}</p>}
        </div>}

        <div className="backup-selection-bar">
          <div className="backup-selection-status">
            <span className={selectedIds.size > 0 ? "backup-selected-count" : "muted"}>
              {t("已选 {0} 道题目", selectedIds.size)}
            </span>
            {activeTab === "problems" && selectedIds.size > 0 && <button
              type="button"
              className={`backup-mini-toggle${showSelectedOnly ? " is-active" : ""}`}
              onClick={() => setShowSelectedOnly((value) => !value)}
            >{t("仅看已选")}</button>}
          </div>
          <div className="backup-selection-actions">
            <button type="button" className="text-button" onClick={selectAllCurrentTab}>{t("全选当前列表")}</button>
            <button type="button" className="text-button" disabled={selectedIds.size === 0} onClick={() => { setSelectedIds(new Set()); setShowSelectedOnly(false); }}>{t("清空选择")}</button>
          </div>
        </div>
      </>}
      <ErrorNotice message={error} />
    </div>
    <div className="modal-actions backup-export-actions">
      {mode === "selected" && <div className="backup-segmented backup-source-toggle" role="group" aria-label={t("导出格式")}>
        <button
          type="button"
          className={`backup-segmented-btn${exportFormat === "backup" ? " is-active" : ""}`}
          onClick={() => setExportFormat("backup")}
        >{t("备份格式")}</button>
        <button
          type="button"
          className={`backup-segmented-btn${exportFormat === "pack" ? " is-active" : ""}`}
          onClick={() => setExportFormat("pack")}
        >{t("可编辑题包（给 Web AI）")}</button>
      </div>}
      <div className="backup-action-buttons">
        <button type="button" className="button" disabled={isExporting} onClick={onClose}>{t("取消")}</button>
        <button type="button" className="button button-primary" disabled={isConfirmDisabled} onClick={() => void confirmExport()}>
          {isExporting
            ? t("导出中…")
            : mode === "all"
              ? t("导出完整备份")
              : exportFormat === "pack"
                ? t("导出题包 ({0})", selectedIds.size)
                : t("导出所选 ({0})", selectedIds.size)}
        </button>
      </div>
    </div>
  </Modal>;
}

export function BackupRestoreModal({
  backup,
  existingTasks,
  onClose,
  onRestored,
}: {
  backup: BackupPayload;
  existingTasks: Task[];
  onClose: () => void;
  onRestored: (result: BackupRestoreResult, restoredTaskIds: string[]) => Promise<void>;
}) {
  const { t, locale } = useLanguage();
  const existingIdSet = useMemo(() => new Set(existingTasks.map((task) => task.id)), [existingTasks]);
  const customTasks = useMemo(() => backup.custom_tasks || [], [backup.custom_tasks]);
  const [selectedCustomIds, setSelectedCustomIds] = useState<Set<string>>(() => new Set((backup.custom_tasks || []).map((task) => task.id)));
  const [shouldOverwriteExisting, setShouldOverwriteExisting] = useState(true);
  const [shouldIncludeProgress, setShouldIncludeProgress] = useState(true);
  const [isRestoring, setIsRestoring] = useState(false);
  const [error, setError] = useState("");

  const existingInBackup = useMemo(
    () => customTasks.filter((task) => existingIdSet.has(task.id)),
    [customTasks, existingIdSet],
  );
  const newInBackup = useMemo(
    () => customTasks.filter((task) => !existingIdSet.has(task.id)),
    [customTasks, existingIdSet],
  );
  const hasBuiltinRecords = useMemo(() => {
    const customSet = new Set(customTasks.map((task) => task.id));
    return (backup.task_ids || []).some((id) => !customSet.has(id))
      || Object.keys(backup.progress || {}).some((id) => !customSet.has(id));
  }, [backup, customTasks]);

  function toggleTask(taskId: string) {
    setSelectedCustomIds((previous) => {
      const next = new Set(previous);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  }

  async function confirmRestore() {
    setIsRestoring(true);
    setError("");
    try {
      const payload = sliceBackupForSelection(backup, selectedCustomIds, hasBuiltinRecords && shouldIncludeProgress);
      const endpoint = `/library/restore?overwrite_existing=${shouldOverwriteExisting}&include_progress=${shouldIncludeProgress}`;
      const result = await api<BackupRestoreResult>(endpoint, { method: "POST", body: JSON.stringify(payload) });
      await onRestored(result, payload.task_ids);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setIsRestoring(false);
    }
  }

  const effectiveSelectedCount = Array.from(selectedCustomIds).filter(
    (id) => shouldOverwriteExisting || !existingIdSet.has(id),
  ).length;
  const isConfirmDisabled = isRestoring || (effectiveSelectedCount === 0 && !(hasBuiltinRecords && shouldIncludeProgress));

  return <Modal title={t("导入备份")} onClose={onClose} isBusy={isRestoring} wide>
    <div className="backup-dialog-body">
      <p className="muted">
        {t("备份含 {0} 道自建题（其中 {1} 道已存在，{2} 道为新题）。未选中的题库内容会保持不变。",
          customTasks.length, existingInBackup.length, newInBackup.length)}
      </p>
      <div className="backup-options">
        <label className="backup-checkbox-option">
          <input
            type="checkbox"
            checked={shouldOverwriteExisting}
            onChange={(event) => setShouldOverwriteExisting(event.target.checked)}
          />
          <span>{t("替换已存在的题目（取消勾选则跳过已有题目，保留原题）")}</span>
        </label>
        <label className="backup-checkbox-option">
          <input
            type="checkbox"
            checked={shouldIncludeProgress}
            onChange={(event) => setShouldIncludeProgress(event.target.checked)}
          />
          <span>{t("同时恢复学习记录与代码草稿（取消勾选则仅替换题目内容）")}</span>
        </label>
      </div>
      {!!customTasks.length && <>
        <div className="backup-selection-bar">
          <span className="muted">{t("已勾选 {0} / {1} 道自建题", selectedCustomIds.size, customTasks.length)}</span>
          <div className="backup-selection-actions">
            <button type="button" className="text-button" onClick={() => setSelectedCustomIds(new Set(customTasks.map((item) => item.id)))}>{t("全选")}</button>
            <button type="button" className="text-button" onClick={() => setSelectedCustomIds(new Set(existingInBackup.map((item) => item.id)))}>{t("仅选已存在")}</button>
            <button type="button" className="text-button" onClick={() => setSelectedCustomIds(new Set(newInBackup.map((item) => item.id)))}>{t("仅选新题")}</button>
            <button type="button" className="text-button" onClick={() => setSelectedCustomIds(new Set())}>{t("清空")}</button>
          </div>
        </div>
        <div className="backup-scroll-panel">
          {customTasks.map((task) => {
            const exists = existingIdSet.has(task.id);
            const isChecked = selectedCustomIds.has(task.id);
            const title = (locale === "en" ? task.title_en : task.title) || task.title;
            const statusClass = !exists ? "is-new" : (shouldOverwriteExisting ? "is-replace" : "is-skip");
            const statusText = !exists
              ? t("新题")
              : (shouldOverwriteExisting ? t("已存在 · 将替换") : t("已存在 · 将跳过"));
            return <label key={task.id} className={`backup-list-row${isChecked ? " is-selected" : ""}`}>
              <input type="checkbox" checked={isChecked} onChange={() => toggleTask(task.id)} />
              {task.problem_number != null && <span className="backup-task-number">#{task.problem_number}</span>}
              <span className="backup-task-title">{title}</span>
              <span className={`backup-status-pill ${statusClass}`}>{statusText}</span>
            </label>;
          })}
        </div>
      </>}
      <ErrorNotice message={error} />
    </div>
    <div className="modal-actions">
      <button type="button" className="button" disabled={isRestoring} onClick={onClose}>{t("取消")}</button>
      <button type="button" className="button button-primary" disabled={isConfirmDisabled} onClick={() => void confirmRestore()}>
        {isRestoring ? t("导入中…") : t("确认导入")}
      </button>
    </div>
  </Modal>;
}
