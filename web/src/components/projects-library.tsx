"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Download,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Sparkles,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { api, apiResponse, errorMessage } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import { humanizeSlug, localizedText } from "@/lib/localized-content";
import { INTUITION_EVENT, loadIntuitionMastered } from "@/lib/intuition-mode";
import {
  getDefaultLocalEnv,
  loadSavedLocalEnvs,
  persistSavedLocalEnvs,
  type SavedLocalEnv,
} from "@/lib/local-envs";
import {
  LOCAL_PYTHON_KEY,
  readLocalPref,
  type ProjectCategory,
  type SavedProject,
} from "@/lib/project-helpers";
import { ProjectsEmptyIllustration } from "./empty-illustrations";
import { useLibrary } from "./library-provider";
import { DialogLoading, LoadingState } from "./loading-state";
import { ErrorNotice, Modal } from "./ui";
import { RadialProgressRing } from "./ui/haulix-widgets";

const LocalCompanionModal = dynamic(
  () => import("./local-companion-modal").then((m) => m.LocalCompanionModal),
  { loading: DialogLoading },
);
const LocalEnvsModal = dynamic(
  () => import("./local-envs-modal").then((m) => m.LocalEnvsModal),
  { loading: DialogLoading },
);
const ProjectAssemblerModal = dynamic(
  () => import("./project-assembler-modal").then((m) => m.ProjectAssemblerModal),
  { loading: DialogLoading },
);

export { EXTERNAL_SOURCE_DIR_KEY, LOCAL_PYTHON_KEY, type ProjectCategory, type SavedProject } from "@/lib/project-helpers";

export function ProjectsLibrary({
  initialData = null,
}: {
  initialData?: { projects: SavedProject[]; categories?: ProjectCategory[] } | null;
} = {}) {
  const { t, locale } = useLanguage();
  const { account, tasks, categories, study_plans: plans = [], refresh: refreshLibrary } = useLibrary();
  const [projects, setProjects] = useState<SavedProject[]>(() => initialData?.projects ?? []);
  const [projectCategories, setProjectCategories] = useState<ProjectCategory[]>(() => initialData?.categories ?? []);
  const [intuitionMastered, setIntuitionMastered] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    const sync = () => setIntuitionMastered(loadIntuitionMastered());
    const onVisible = () => {
      if (document.visibilityState === "visible") sync();
    };
    sync();
    window.addEventListener(INTUITION_EVENT, sync);
    window.addEventListener("storage", sync);
    window.addEventListener("focus", sync);
    window.addEventListener("pageshow", sync);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener(INTUITION_EVENT, sync);
      window.removeEventListener("storage", sync);
      window.removeEventListener("focus", sync);
      window.removeEventListener("pageshow", sync);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  const [categoryFilter, setCategoryFilter] = useState("");
  const [projectQuery, setProjectQuery] = useState("");
  const [isCreatingCategory, setIsCreatingCategory] = useState(false);
  const [newCatZh, setNewCatZh] = useState("");
  const [newCatEn, setNewCatEn] = useState("");
  const [newCatParentId, setNewCatParentId] = useState("");
  const [isSavingCategory, setIsSavingCategory] = useState(false);
  const [isLoading, setIsLoading] = useState(!initialData);
  const [error, setError] = useState("");
  const [assemblerTarget, setAssemblerTarget] = useState<SavedProject | null | undefined>(undefined);
  const [deletingProject, setDeletingProject] = useState<SavedProject | null>(null);
  const [busyId, setBusyId] = useState("");
  const [statusBanner, setStatusBanner] = useState("");
  const [savedLocalEnvs, setSavedLocalEnvs] = useState<SavedLocalEnv[]>([]);
  const [isManagingEnvs, setIsManagingEnvs] = useState(false);
  const [companionSlug, setCompanionSlug] = useState<string | null>(null);
  const [collapsedProjects, setCollapsedProjects] = useState<Record<string, boolean>>({});

  function toggleProjectCollapsed(projectId: string) {
    setCollapsedProjects((prev) => ({ ...prev, [projectId]: !prev[projectId] }));
  }

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      setSavedLocalEnvs(loadSavedLocalEnvs(readLocalPref(LOCAL_PYTHON_KEY)));
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);
  const canEdit = account?.role !== "guest";

  function updateSavedLocalEnvs(next: SavedLocalEnv[]) {
    setSavedLocalEnvs(next);
    persistSavedLocalEnvs(next);
    const def = getDefaultLocalEnv(next);
    if (def) {
      try {
        window.localStorage.setItem(LOCAL_PYTHON_KEY, def.command);
      } catch {
        // ignore storage errors
      }
    }
  }

  const projectCatById = useMemo(
    () => new Map(projectCategories.map((cat) => [cat.id, cat])),
    [projectCategories],
  );
  const projectCatTree = useMemo(() => {
    const parents = projectCategories.filter((c) => !c.parent_id);
    const childrenByParent = new Map<string, ProjectCategory[]>();
    for (const c of projectCategories) {
      if (c.parent_id && projectCatById.has(c.parent_id)) {
        const list = childrenByParent.get(c.parent_id) || [];
        list.push(c);
        childrenByParent.set(c.parent_id, list);
      }
    }
    return { parents, childrenByParent };
  }, [projectCategories, projectCatById]);

  const projectCatCounts = useMemo(() => {
    const direct = new Map<string, number>();
    const rollup = new Map<string, number>();
    let uncategorized = 0;
    for (const proj of projects) {
      if (!proj.category_id) {
        uncategorized += 1;
        continue;
      }
      direct.set(proj.category_id, (direct.get(proj.category_id) || 0) + 1);
      rollup.set(proj.category_id, (rollup.get(proj.category_id) || 0) + 1);
      const cat = projectCatById.get(proj.category_id);
      if (cat?.parent_id) {
        rollup.set(cat.parent_id, (rollup.get(cat.parent_id) || 0) + 1);
      }
    }
    return { direct, rollup, uncategorized };
  }, [projects, projectCatById]);

  const activeCategoryObj = categoryFilter && categoryFilter !== "uncategorized"
    ? projectCatById.get(categoryFilter)
    : undefined;
  const activeParentId = activeCategoryObj
    ? (activeCategoryObj.parent_id && projectCatById.has(activeCategoryObj.parent_id)
      ? activeCategoryObj.parent_id
      : activeCategoryObj.id)
    : "";
  const activeSubCategories = activeParentId ? (projectCatTree.childrenByParent.get(activeParentId) ?? []) : [];

  const visibleProjects = useMemo(() => {
    const q = projectQuery.trim().toLowerCase();
    const childIds =
      categoryFilter && categoryFilter !== "uncategorized"
        ? new Set((projectCatTree.childrenByParent.get(categoryFilter) ?? []).map((c) => c.id))
        : null;
    return projects.filter((p) => {
      if (categoryFilter === "uncategorized" && p.category_id) return false;
      if (childIds && p.category_id !== categoryFilter && !(p.category_id && childIds.has(p.category_id))) return false;
      if (!q) return true;
      const haystack = [
        p.title,
        p.slug,
        p.description,
        ...p.modules.map((m) => `${m.title ?? ""} ${m.title_en ?? ""} ${m.module}`),
      ].join(" ").toLowerCase();
      return haystack.includes(q);
    });
  }, [projects, categoryFilter, projectCatTree, projectQuery]);

  function projectCatName(cat: ProjectCategory): string {
    return localizedText(locale, t, cat.name_zh, cat.name_en === cat.name_zh ? "" : cat.name_en, t("项目分类"));
  }

  function projectTitleOf(project: SavedProject): string {
    return localizedText(locale, t, project.title, project.title_en, humanizeSlug(project.slug) || t("未命名项目"));
  }

  function projectDescriptionOf(project: SavedProject): string {
    return localizedText(locale, t, project.description, project.description_en,
      project.description || project.description_en ? t("暂无英文简介") : "");
  }

  function projectCatPath(categoryId: string | null | undefined): string {
    if (!categoryId) return "";
    const cat = projectCatById.get(categoryId);
    if (!cat) return "";
    const selfName = projectCatName(cat);
    if (cat.parent_id) {
      const parent = projectCatById.get(cat.parent_id);
      if (parent) return `${projectCatName(parent)} · ${selfName}`;
    }
    return selfName;
  }

  const loadProjects = useCallback(async (silent = false) => {
    if (!silent) setIsLoading(true);
    setError("");
    try {
      const data = await api<{ projects: SavedProject[]; categories?: ProjectCategory[] }>("/projects", { cache: "no-store" });
      setProjects(data.projects || []);
      setProjectCategories(data.categories || []);
    } catch (failure) {
      if (!silent) setError(errorMessage(failure));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void loadProjects(Boolean(initialData));
    });
    return () => { active = false; };
  }, [loadProjects, initialData]);

  async function createProjectCategoryInline() {
    if (!newCatZh.trim() || isSavingCategory) return;
    setIsSavingCategory(true);
    setError("");
    try {
      const created = await api<ProjectCategory>("/projects/categories", {
        method: "POST",
        body: JSON.stringify({
          name_zh: newCatZh.trim(),
          name_en: newCatEn.trim(),
          parent_id: newCatParentId || null,
        }),
      });
      setProjectCategories((prev) => (prev.some((c) => c.id === created.id) ? prev : [...prev, created]));
      setNewCatZh("");
      setNewCatEn("");
      setNewCatParentId("");
      setIsCreatingCategory(false);
      setStatusBanner(t("已创建项目分类「{0}」。", projectCatName(created)));
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setIsSavingCategory(false);
    }
  }

  async function exportProject(project: SavedProject) {
    setBusyId(project.id);
    setError("");
    try {
      const response = await apiResponse(`/projects/${encodeURIComponent(project.id)}/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          local_python: (project.local_python || "").trim(),
          data_path: (project.data_dir || "").trim(),
        }),
      });
      const blob = await response.blob();
      const disposition = response.headers.get("content-disposition") || "";
      const filename = disposition.match(/filename="?([^"]+)"?/i)?.[1] || `${project.slug || "project"}.zip`;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusyId("");
    }
  }

  async function removeProjectModules(project: SavedProject, taskIds: string[]) {
    if (!taskIds.length) return;
    setBusyId(project.id);
    setError("");
    try {
      let latest: SavedProject | null = null;
      const dangling = new Set<string>();
      for (const taskId of taskIds) {
        const result = await api<{ project: SavedProject; dangling_refs: Record<string, string[]> }>(
          `/projects/${encodeURIComponent(project.id)}/modules/${encodeURIComponent(taskId)}`,
          { method: "DELETE" },
        );
        latest = result.project;
        for (const names of Object.values(result.dangling_refs || {})) names.forEach((n) => dangling.add(n));
      }
      await loadProjects(true);
      if (latest) toast.success(t("已从项目移出 {0} 个模块", taskIds.length));
      if (dangling.size) {
        toast.warning(
          t("脚本仍引用 {0}：请点「AI 迭代」复制提示词，Web AI 会自动清理这些引用。", Array.from(dangling).join(", ")),
          { duration: 9000 },
        );
      }
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusyId("");
    }
  }

  async function confirmDelete() {
    if (!deletingProject) return;
    setBusyId(deletingProject.id);
    setError("");
    try {
      await apiResponse(`/projects/${encodeURIComponent(deletingProject.id)}`, { method: "DELETE" });
      setDeletingProject(null);
      await loadProjects();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusyId("");
    }
  }

  return (
    <main className="projects-workspace workspace-scroll" tabIndex={0}>
      <header className="projects-header">
        <div className="projects-title-block">
          <h1>{t("项目库")}</h1>
          <p>{t("把文档、论文或练习题变成可本地运行的实战项目，边做题边同步草稿。")}</p>
        </div>
        {canEdit && (
          <div className="projects-header-actions">
            <button type="button" className="button" onClick={() => setCompanionSlug(projects[0]?.slug ?? "")}>
              <Terminal size={15} />
              {t("本机伴侣")}
            </button>
            <button type="button" className="button" onClick={() => setIsManagingEnvs(true)}>
              <Settings2 size={15} />
              {t("本机环境 ({0})", savedLocalEnvs.length)}
            </button>
            <button type="button" className="button" onClick={() => setIsCreatingCategory(true)}>
              <Plus size={15} />
              {t("新建分类")}
            </button>
            <button
              type="button"
              className={projects.length > 0 ? "button button-primary" : "button"}
              onClick={() => setAssemblerTarget(null)}
            >
              <Plus size={16} />
              {t("新建项目")}
            </button>
          </div>
        )}
      </header>

      {/* Show 3-step onboarding strip only when the user has not created any projects yet */}
      {!isLoading && !projects.length && (
        <ol className="projects-guide-strip" aria-label={t("使用流程")}>
          <li>
            <span className="projects-guide-num">1</span>
            <span>{t("选文档/内容或题库，一键复制提示词")}</span>
          </li>
          <li>
            <span className="projects-guide-num">2</span>
            <span>{t("贴回 Web AI 返回的 JSON，自动入库题目与项目")}</span>
          </li>
          <li>
            <span className="projects-guide-num">3</span>
            <span>{t("点击导出 .zip，本地一条命令直接运行")}</span>
          </li>
        </ol>
      )}

      {statusBanner && (
        <div className="project-notice projects-status-banner" role="status">
          <span>{statusBanner}</span>
          <button type="button" className="icon-button" aria-label={t("关闭")} onClick={() => setStatusBanner("")}>
            <X size={14} />
          </button>
        </div>
      )}

      <ErrorNotice message={error} onRetry={() => void loadProjects()} />
      {isLoading && <LoadingState />}

      {!isLoading && !projects.length && !error && (
        <section className="projects-empty-card">
          <ProjectsEmptyIllustration />
          <h2>{t("创建你的第一个实战项目")}</h2>
          <p>
            {t("既可以从书架里的论文/讲义直接同时生成「配套题目 + 可运行项目」，也可以挑选已做题目拼装本地实验。")}
          </p>
          {canEdit && (
            <div className="projects-empty-actions">
              <button type="button" className="button button-primary" onClick={() => setAssemblerTarget(null)}>
                <Sparkles size={15} />
                {t("立即新建项目")}
              </button>
              <Link href="/documents" className="button">
                <BookOpen size={15} />
                {t("去文档书架选资料")}
              </Link>
            </div>
          )}
        </section>
      )}

      {!isLoading && projects.length > 0 && (
        <>
          <div className="projects-filter-bar">
            <label className="search-field projects-search-field">
              <Search size={14} aria-hidden="true" />
              <input
                type="search"
                value={projectQuery}
                aria-label={t("搜索项目")}
                placeholder={t("搜索项目、目录或模块…")}
                onChange={(event) => setProjectQuery(event.target.value)}
              />
            </label>
            {(projectCategories.length > 0 || projectCatCounts.uncategorized > 0) && (
              <div className="projects-shelf-tabs" role="tablist" aria-label={t("项目两级分类筛选")}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={!categoryFilter}
                  className={`shelf-tab ${!categoryFilter ? "is-active" : ""}`}
                  onClick={() => setCategoryFilter("")}
                >
                  {t("全部")} <span>{projects.length}</span>
                </button>
                {projectCatTree.parents.map((parent) => {
                  const count = projectCatCounts.rollup.get(parent.id) || 0;
                  const isActive = categoryFilter === parent.id || activeParentId === parent.id;
                  return (
                    <button
                      key={parent.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      className={`shelf-tab ${isActive ? "is-active" : ""}`}
                      onClick={() => setCategoryFilter(parent.id)}
                    >
                      {projectCatName(parent)} <span>{count}</span>
                    </button>
                  );
                })}
                {projectCatCounts.uncategorized > 0 && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={categoryFilter === "uncategorized"}
                    className={`shelf-tab ${categoryFilter === "uncategorized" ? "is-active" : ""}`}
                    onClick={() => setCategoryFilter("uncategorized")}
                  >
                    {t("未分类")} <span>{projectCatCounts.uncategorized}</span>
                  </button>
                )}
              </div>
            )}
          </div>
          {activeSubCategories.length > 0 && (
            <div className="projects-sub-pills" role="group" aria-label={t("二级项目子类")}>
              <button
                type="button"
                className={`shelf-sub-pill ${categoryFilter === activeParentId ? "is-active" : ""}`}
                onClick={() => setCategoryFilter(activeParentId)}
              >
                {t("全部")} <span>{projectCatCounts.rollup.get(activeParentId) || 0}</span>
              </button>
              {activeSubCategories.map((sub) => (
                <button
                  key={sub.id}
                  type="button"
                  className={`shelf-sub-pill ${categoryFilter === sub.id ? "is-active" : ""}`}
                  onClick={() => setCategoryFilter(sub.id)}
                >
                  {projectCatName(sub)} <span>{projectCatCounts.direct.get(sub.id) || 0}</span>
                </button>
              ))}
            </div>
          )}
        <div className="projects-list">
          {visibleProjects.map((project) => {
            const intuitionOnlyCount = project.modules.filter(
              (m) => m.status !== "solved" && m.status !== "missing" && intuitionMastered.has(m.task_id),
            ).length;
            const understoodCount = Math.min(project.module_count, project.solved_count + intuitionOnlyCount);
            const pct = project.module_count ? Math.round((understoodCount / project.module_count) * 100) : 0;
            const clips = project.data_clips || [];
            const catLabel = projectCatPath(project.category_id);
            const missingModules = project.modules.filter((m) => m.status === "missing");

            return (
              <article className="project-card" key={project.id}>
                <div className="project-card-head">
                  <div className="project-card-title-block">
                    <RadialProgressRing
                      percent={pct}
                      size={44}
                      strokeWidth={3.5}
                      label={t("已掌握 {0} / {1} 模块", understoodCount, project.module_count)}
                    />
                    <div className="project-card-meta">
                      <div className="project-card-title-line">
                        <h2 title={projectTitleOf(project)}>{projectTitleOf(project)}</h2>
                        {catLabel && <span className="project-category-badge">{catLabel}</span>}
                        {project.data_mode === "real" && (
                          <span className="projects-env-badge is-ready">{t("真实数据 ({0})", clips.length)}</span>
                        )}
                      </div>
                      <p className="project-row-desc" title={projectDescriptionOf(project)}>
                        {projectDescriptionOf(project) || "\u00a0"}
                      </p>
                      <div className="project-row-stats">
                        <span className="project-row-stat-main">
                          {intuitionOnlyCount > 0
                            ? t("{0}/{1} 通过 · {2} 已看懂", project.solved_count, project.module_count, intuitionOnlyCount)
                            : t("{0} / {1} 模块已通过", project.solved_count, project.module_count)}
                        </span>
                        <span className="project-inline-bar" aria-hidden="true">
                          <span
                            className={`project-inline-bar-fill${pct === 100 && project.module_count > 0 ? " is-complete" : ""}`}
                            style={{ width: `${pct}%` }}
                          />
                        </span>
                        {project.draft_count > 0 && (
                          <span className="project-row-drafts">{t("{0} 份草稿", project.draft_count)}</span>
                        )}
                        <code className="project-row-slug" title={`${project.slug}/`}>{project.slug}/</code>
                      </div>
                    </div>
                  </div>
                  <div className="project-card-primary-action">
                    {canEdit && (
                      <button
                        type="button"
                        className="button button-small button-primary"
                        onClick={() => setCompanionSlug(project.slug)}
                      >
                        <Terminal size={13} />
                        {t("本机直跑")}
                      </button>
                    )}
                    {canEdit && (
                      <button
                        type="button"
                        className="button button-small"
                        onClick={() => setAssemblerTarget(project)}
                      >
                        <RefreshCw size={13} />
                        {t("AI 迭代")}
                      </button>
                    )}
                    <button
                      type="button"
                      className="button button-small"
                      disabled={busyId === project.id}
                      onClick={() => void exportProject(project)}
                    >
                      <Download size={14} />
                      {busyId === project.id ? t("正在打包…") : t("导出 .zip")}
                    </button>
                    {canEdit && (
                      <button
                        type="button"
                        className="icon-button danger"
                        aria-label={t("删除项目")}
                        title={t("删除项目")}
                        onClick={() => setDeletingProject(project)}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>

                <div className="project-card-fold-bar">
                  <button
                    type="button"
                    className="project-card-fold-toggle"
                    aria-expanded={!collapsedProjects[project.id]}
                    onClick={() => toggleProjectCollapsed(project.id)}
                  >
                    <span>
                      {collapsedProjects[project.id]
                        ? t("展开模块列表 ({0})", project.module_count)
                        : t("收起模块列表 ({0})", project.module_count)}
                    </span>
                    {collapsedProjects[project.id] ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
                  </button>
                </div>

                {!collapsedProjects[project.id] && (
                <div className="project-card-body">
                  {missingModules.length > 0 && (
                    <div className="project-module-missing-bar" role="status">
                      <span>
                        {t("{0} 个模块对应的题目已从题库删除，导出 .zip 时会被跳过。", missingModules.length)}
                      </span>
                      {canEdit && (
                        <button
                          type="button"
                          className="button button-small"
                          disabled={busyId === project.id}
                          onClick={() => void removeProjectModules(project, missingModules.map((m) => m.task_id))}
                        >
                          <Trash2 size={13} />
                          {t("一键移出已删除模块")}
                        </button>
                      )}
                    </div>
                  )}
                  <ul className="project-module-list">
                    {project.modules.map((m, idx) => {
                      const label = localizedText(locale, t, m.title || m.role, m.title_en || m.role_en, m.module);
                      if (m.status === "missing") {
                        return (
                          <li key={m.task_id} className="project-module-item is-missing">
                            <div className="project-module-row is-missing">
                              <span className="project-module-index">{String(idx + 1).padStart(2, "0")}</span>
                              <span className="project-module-dot is-missing" aria-hidden="true" />
                              <span className="project-module-name">{label}</span>
                            </div>
                            <div className="project-module-trailing">
                              {canEdit && (
                                <button
                                  type="button"
                                  className="project-module-remove"
                                  disabled={busyId === project.id}
                                  aria-label={t("从项目移出 {0}", label)}
                                  onClick={() => void removeProjectModules(project, [m.task_id])}
                                >
                                  <X size={13} />
                                  {t("移出")}
                                </button>
                              )}
                              <span className="project-module-status is-missing">{t("已删除")}</span>
                            </div>
                          </li>
                        );
                      }
                      const isIntuitionDone = m.status !== "solved" && intuitionMastered.has(m.task_id);
                      const statusLabel =
                        m.status === "solved"
                          ? t("已通过")
                          : isIntuitionDone
                            ? t("已看懂")
                            : m.has_draft
                              ? t("草稿")
                              : t("待探索");
                      const statusClass =
                        m.status === "solved"
                          ? "is-solved"
                          : isIntuitionDone
                            ? "is-understood"
                            : m.has_draft
                              ? "is-draft"
                              : "is-todo";
                      const problemHref = `/problems/${encodeURIComponent(m.task_id)}?returnTo=${encodeURIComponent("/projects")}`;
                      return (
                        <li key={m.task_id} className="project-module-item">
                          <Link href={problemHref} className="project-module-row">
                            <span className="project-module-index">{String(idx + 1).padStart(2, "0")}</span>
                            <span className={`project-module-dot ${statusClass}`} aria-hidden="true" />
                            <span className="project-module-name">{label}</span>
                            <span className="project-module-go" aria-hidden="true">
                              <ArrowRight size={13} />
                            </span>
                          </Link>
                          <div className="project-module-trailing">
                            <Link href={problemHref} className={`project-module-status ${statusClass}`}>
                              {statusLabel}
                            </Link>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
                )}
              </article>
            );
          })}
          {!visibleProjects.length && (
            <p className="muted project-task-empty">{t("当前分类下还没有项目。")}</p>
          )}
        </div>
        </>
      )}

      {isCreatingCategory && (
        <Modal title={t("新建一级 / 二级项目分类")} onClose={() => setIsCreatingCategory(false)} isBusy={isSavingCategory}>
          <form
            className="form-stack"
            onSubmit={(event) => {
              event.preventDefault();
              void createProjectCategoryInline();
            }}
          >
            <label className="form-label">
              {t("上级分类（留空则创建一级分类）")}
              <select className="field" value={newCatParentId} onChange={(event) => setNewCatParentId(event.target.value)}>
                <option value="">{t("作为一级分类（例如：机器学习）")}</option>
                {projectCatTree.parents.map((parent) => (
                  <option key={parent.id} value={parent.id}>
                    {t("挂载到「{0}」下（二级子类）", projectCatName(parent))}
                  </option>
                ))}
              </select>
            </label>
            <label className="form-label">
              {t("中文名称（如：机器学习 或 CS336）")}
              <input className="field" required maxLength={60} value={newCatZh} onChange={(event) => setNewCatZh(event.target.value)} />
            </label>
            <label className="form-label">
              {t("英文名称（可选，如：Machine Learning）")}
              <input className="field" maxLength={80} value={newCatEn} onChange={(event) => setNewCatEn(event.target.value)} />
            </label>
            <div className="modal-actions">
              <button type="button" className="button" onClick={() => setIsCreatingCategory(false)} disabled={isSavingCategory}>
                {t("取消")}
              </button>
              <button type="submit" className="button button-primary" disabled={isSavingCategory || !newCatZh.trim()}>
                {t(isSavingCategory ? "创建中…" : "创建分类")}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {assemblerTarget !== undefined && (
        <ProjectAssemblerModal
          initialProject={assemblerTarget}
          savedEnvs={savedLocalEnvs}
          onOpenEnvManager={() => setIsManagingEnvs(true)}
          tasks={tasks}
          categories={categories}
          plans={plans}
          onClose={() => setAssemblerTarget(undefined)}
          onSaved={(saved, addedProblems = 0) => {
            setAssemblerTarget(undefined);
            setStatusBanner(
              addedProblems > 0
                ? t("项目「{0}」已保存，并同时导入 {1} 道配套练习题。", projectTitleOf(saved), addedProblems)
                : t("项目「{0}」已保存到项目库。", projectTitleOf(saved)),
            );
            void loadProjects();
            if (addedProblems > 0) {
              void refreshLibrary().catch(() => undefined);
            }
          }}
        />
      )}

      {companionSlug !== null && (
        <LocalCompanionModal
          projects={projects}
          initialSlug={companionSlug}
          defaultLocalPython={getDefaultLocalEnv(savedLocalEnvs)?.command ?? ""}
          onClose={() => setCompanionSlug(null)}
        />
      )}

      {isManagingEnvs && (
        <LocalEnvsModal
          envs={savedLocalEnvs}
          onChange={updateSavedLocalEnvs}
          onClose={() => setIsManagingEnvs(false)}
        />
      )}

      {deletingProject && (
        <Modal title={t("删除项目")} onClose={() => setDeletingProject(null)} isBusy={busyId === deletingProject.id}>
          <p>{t("确定删除「{0}」？关联的题目和代码草稿不会受影响。", projectTitleOf(deletingProject))}</p>
          <div className="modal-actions">
            <button type="button" className="button" onClick={() => setDeletingProject(null)}>
              {t("取消")}
            </button>
            <button
              type="button"
              className="button button-danger"
              disabled={busyId === deletingProject.id}
              onClick={() => void confirmDelete()}
            >
              {t("删除")}
            </button>
          </div>
        </Modal>
      )}
    </main>
  );
}
