"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Check,
  Copy,
  Cpu,
  Database,
  Download,
  FileCode2,
  FolderTree,
  Layers,
  Package,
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
import {
  envKindLabel,
  getDefaultLocalEnv,
  isWslCommand,
  loadSavedLocalEnvs,
  persistSavedLocalEnvs,
  summarizeRuntimeEnv,
  toWslPosixPath,
  type SavedLocalEnv,
} from "@/lib/local-envs";
import {
  EXTERNAL_SOURCE_DIR_KEY,
  LOCAL_PYTHON_KEY,
  extractPythonExecutable,
  formatFileSize,
  inferExternalSourceDir,
  readLocalPref,
  type ProjectCardTab,
  type ProjectCategory,
  type SavedProject,
} from "@/lib/project-helpers";
import { ProjectsEmptyIllustration } from "./empty-illustrations";
import { useLibrary } from "./library-provider";
import { LoadingState } from "./loading-state";
import { LocalCompanionModal } from "./local-companion-modal";
import { LocalEnvsModal } from "./local-envs-modal";
import { ProjectAssemblerModal } from "./project-assembler-modal";
import { ErrorNotice, Modal } from "./ui";
import { RadialProgressRing } from "./ui/haulix-widgets";

export { EXTERNAL_SOURCE_DIR_KEY, LOCAL_PYTHON_KEY, type ProjectCategory, type SavedProject } from "@/lib/project-helpers";
export { ProjectAssemblerModal } from "./project-assembler-modal";

export function ProjectsLibrary({
  initialData = null,
}: {
  initialData?: { projects: SavedProject[]; categories?: ProjectCategory[] } | null;
} = {}) {
  const { t, locale } = useLanguage();
  const { account, tasks, categories, study_plans: plans = [], refresh: refreshLibrary } = useLibrary();
  const [projects, setProjects] = useState<SavedProject[]>(() => initialData?.projects ?? []);
  const [projectCategories, setProjectCategories] = useState<ProjectCategory[]>(() => initialData?.categories ?? []);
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
  const [activeTabByProject, setActiveTabByProject] = useState<Record<string, ProjectCardTab>>({});
  const [activeFileByProject, setActiveFileByProject] = useState<Record<string, string>>({});
  const [activeClipByProject, setActiveClipByProject] = useState<Record<string, string>>({});
  const [expandedExtByProject, setExpandedExtByProject] = useState<Record<string, boolean>>({});
  const [envDrafts, setEnvDrafts] = useState<
    Record<string, { local_python: string; external_source_dir: string; data_dir: string; category_id: string }>
  >({});
  const [savedEnvId, setSavedEnvId] = useState("");
  const [copiedCmdId, setCopiedCmdId] = useState("");
  const [statusBanner, setStatusBanner] = useState("");
  const [savedLocalEnvs, setSavedLocalEnvs] = useState<SavedLocalEnv[]>([]);
  const [isManagingEnvs, setIsManagingEnvs] = useState(false);
  const [isOpeningCompanion, setIsOpeningCompanion] = useState(false);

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
    return locale === "en" ? cat.name_en || cat.name_zh : cat.name_zh || cat.name_en;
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
    void loadProjects(Boolean(initialData));
  }, [loadProjects, initialData]);

  function selectCardTab(project: SavedProject, tab: ProjectCardTab) {
    setActiveTabByProject((prev) => ({ ...prev, [project.id]: tab }));
    if (tab === "settings" && !envDrafts[project.id]) {
      setEnvDrafts((prev) => ({
        ...prev,
        [project.id]: {
          local_python: project.local_python || readLocalPref(LOCAL_PYTHON_KEY),
          external_source_dir: inferExternalSourceDir(
            project.local_python || readLocalPref(LOCAL_PYTHON_KEY),
            project.external_source_dir || readLocalPref(EXTERNAL_SOURCE_DIR_KEY),
          ),
          data_dir: project.data_dir || "",
          category_id: project.category_id || "",
        },
      }));
    }
  }

  async function createProjectCategoryInline() {
    if (!newCatZh.trim() || isSavingCategory) return;
    setIsSavingCategory(true);
    setError("");
    try {
      const created = await api<ProjectCategory>("/projects/categories", {
        method: "POST",
        body: JSON.stringify({
          name_zh: newCatZh.trim(),
          name_en: (newCatEn.trim() || newCatZh.trim()),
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

  async function saveProjectEnv(project: SavedProject) {
    const draft = envDrafts[project.id];
    if (!draft) return;
    setBusyId(project.id);
    setError("");
    try {
      const result = await api<{ project: SavedProject }>(`/projects/${encodeURIComponent(project.id)}`, {
        method: "PATCH",
        body: JSON.stringify({
          local_python: draft.local_python.trim(),
          external_source_dir: draft.external_source_dir.trim(),
          data_dir: draft.data_dir.trim(),
          category_id: draft.category_id || null,
        }),
      });
      setProjects((prev) => prev.map((item) => (item.id === project.id ? { ...item, ...result.project } : item)));
      setSavedEnvId(project.id);
      window.setTimeout(() => setSavedEnvId((prev) => (prev === project.id ? "" : prev)), 2000);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusyId("");
    }
  }

  async function copyCommand(projectId: string, command: string) {
    try {
      await navigator.clipboard.writeText(command);
      setCopiedCmdId(projectId);
      toast.success(t("已复制命令"));
      window.setTimeout(() => setCopiedCmdId((prev) => (prev === projectId ? "" : prev)), 2000);
    } catch {
      /* clipboard optional */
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

  function toggleFilePreview(projectId: string, filePath: string) {
    setActiveClipByProject((prev) => ({ ...prev, [projectId]: "" }));
    setActiveFileByProject((prev) => ({
      ...prev,
      [projectId]: prev[projectId] === filePath ? "" : filePath,
    }));
  }

  function toggleClipPreview(projectId: string, filename: string) {
    setActiveFileByProject((prev) => ({ ...prev, [projectId]: "" }));
    setActiveClipByProject((prev) => ({
      ...prev,
      [projectId]: prev[projectId] === filename ? "" : filename,
    }));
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
            <button type="button" className="button" onClick={() => setIsOpeningCompanion(true)}>
              <Terminal size={15} />
              {t("本机伴侣")}
            </button>
            <button type="button" className="button" onClick={() => setIsManagingEnvs(true)}>
              <Cpu size={15} />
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
            const pct = project.module_count ? Math.round((project.solved_count / project.module_count) * 100) : 0;
            const rawLocalPy = (project.local_python || "").trim();
            const hasLocalPython = Boolean(extractPythonExecutable(rawLocalPy));
            const useShellRunner = isWslCommand(rawLocalPy);
            const extSourceDir = inferExternalSourceDir(rawLocalPy, project.external_source_dir || "");
            const displayExtSource = useShellRunner && extSourceDir ? toWslPosixPath(extSourceDir) : extSourceDir;
            const runtimeInfo = summarizeRuntimeEnv(rawLocalPy, savedLocalEnvs, locale);
            const extFiles = project.external_files || [];
            const smokeCmd = useShellRunner
              ? "bash run.sh smoke"
              : hasLocalPython
                ? ".\\run smoke"
                : project.commands?.smoke || "python run.py smoke";
            const fullCmd = useShellRunner
              ? "bash run.sh full"
              : hasLocalPython
                ? ".\\run full"
                : project.commands?.full || "python run.py full";
            const syncCmd = useShellRunner
              ? displayExtSource
                ? `bash run.sh sync-external --from "${displayExtSource}"`
                : 'bash run.sh sync-external --from "/mnt/f/path/to/starter-repo"'
              : extSourceDir
                ? `python run.py sync-external --from "${extSourceDir}"`
                : 'python run.py sync-external --from "C:\\path\\to\\starter-repo"';
            const activeTab: ProjectCardTab = activeTabByProject[project.id] || "modules";
            const activePath = activeFileByProject[project.id] || "";
            const activeFile = project.files.find((f) => f.path === activePath) || null;
            const clips = project.data_clips || [];
            const activeClipName = activeClipByProject[project.id] || "";
            const activeClip = clips.find((c) => c.filename === activeClipName) || null;
            const envDraft = envDrafts[project.id] || {
              local_python: project.local_python || "",
              external_source_dir: project.external_source_dir || "",
              data_dir: project.data_dir || "",
              category_id: project.category_id || "",
            };
            const catLabel = projectCatPath(project.category_id);

            return (
              <article className="project-card" key={project.id}>
                <div className="project-card-head">
                  <div className="project-card-title-block">
                    <RadialProgressRing
                      percent={pct}
                      size={44}
                      strokeWidth={3.5}
                      label={t("{0} / {1} 模块已通过", project.solved_count, project.module_count)}
                    />
                    <div className="project-card-meta">
                      <div className="project-card-title-line">
                        <h2>{project.title}</h2>
                        {catLabel && <span className="project-category-badge">{catLabel}</span>}
                        {project.data_mode === "real" && (
                          <span className="projects-env-badge is-ready">{t("真实数据 ({0})", clips.length)}</span>
                        )}
                      </div>
                      {project.description && <p className="project-row-desc">{project.description}</p>}
                      <div className="project-row-stats">
                        <span>{t("{0} / {1} 模块已通过", project.solved_count, project.module_count)}</span>
                        <span className="project-inline-bar" aria-hidden="true">
                          <span
                            className={`project-inline-bar-fill${pct === 100 && project.module_count > 0 ? " is-complete" : ""}`}
                            style={{ width: `${pct}%` }}
                          />
                        </span>
                        {project.draft_count > 0 && <span>{t("{0} 份实时草稿", project.draft_count)}</span>}
                        <code className="project-row-slug">{project.slug}/</code>
                      </div>
                    </div>
                  </div>
                  <div className="project-card-primary-action">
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
                  </div>
                </div>

                {/* Clean 3-tab body: Modules | Run & Scripts | Settings & Iterate */}
                <div className="project-card-tabs" role="tablist" aria-label={t("项目视图切换")}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "modules"}
                    className={`project-card-tab ${activeTab === "modules" ? "is-active" : ""}`}
                    onClick={() => selectCardTab(project, "modules")}
                  >
                    <Layers size={13} />
                    {t("练习模块 ({0})", project.modules.length)}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "scripts"}
                    className={`project-card-tab ${activeTab === "scripts" ? "is-active" : ""}`}
                    onClick={() => selectCardTab(project, "scripts")}
                  >
                    <Terminal size={13} />
                    {t("运行与脚本 ({0})", project.files.length)}
                  </button>
                  {canEdit && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === "settings"}
                      className={`project-card-tab ${activeTab === "settings" ? "is-active" : ""}`}
                      onClick={() => selectCardTab(project, "settings")}
                    >
                      <Settings2 size={13} />
                      {t("迭代与环境")}
                    </button>
                  )}
                </div>

                <div className="project-card-body">
                  {activeTab === "modules" && (() => {
                    const missingModules = project.modules.filter((m) => m.status === "missing");
                    return (
                    <>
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
                        const label = (locale === "en" && m.title_en) || m.title || m.role || m.module;
                        if (m.status === "missing") {
                          return (
                            <li key={m.task_id}>
                              <div className="project-module-row is-missing">
                                <span className="project-module-index">{String(idx + 1).padStart(2, "0")}</span>
                                <span className="project-module-dot is-missing" aria-hidden="true" />
                                <span className="project-module-name">{label}</span>
                                <span className="project-module-status is-missing">{t("题目已删除")}</span>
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
                              </div>
                            </li>
                          );
                        }
                        const statusLabel =
                          m.status === "solved" ? t("已通过") : m.has_draft ? t("草稿") : t("待完成");
                        const statusClass =
                          m.status === "solved" ? "is-solved" : m.has_draft ? "is-draft" : "is-todo";
                        return (
                          <li key={m.task_id}>
                            <Link
                              href={`/problems/${encodeURIComponent(m.task_id)}?returnTo=${encodeURIComponent("/projects")}`}
                              className="project-module-row"
                            >
                              <span className="project-module-index">{String(idx + 1).padStart(2, "0")}</span>
                              <span className={`project-module-dot ${statusClass}`} aria-hidden="true" />
                              <span className="project-module-name">{label}</span>
                              <span className={`project-module-status ${statusClass}`}>{statusLabel}</span>
                              <span className="project-module-go" aria-hidden="true">
                                <ArrowRight size={13} />
                              </span>
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                    </>
                    );
                  })()}

                  {activeTab === "scripts" && (() => {
                    const extExpanded = Boolean(expandedExtByProject[project.id]);
                    const visibleExtFiles = extExpanded ? extFiles : extFiles.slice(0, 5);
                    const hiddenExtCount = Math.max(0, extFiles.length - visibleExtFiles.length);
                    return (
                    <div className="project-scripts-pane">
                      {/* Visual 3-Part Architecture Strip: Runtime Env | Read-Only Copy Source | Outputs */}
                      <div className="project-three-pill-bar">
                        <button
                          type="button"
                          className="project-arch-slot is-runtime"
                          onClick={() => canEdit && selectCardTab(project, "settings")}
                          title={runtimeInfo.detail}
                        >
                          <span className="project-arch-slot-label">
                            <Cpu size={12} aria-hidden="true" />
                            {t("① 运行环境")}
                          </span>
                          <span className="project-arch-slot-val">{runtimeInfo.title}</span>
                          <span className="project-arch-slot-sub">{runtimeInfo.detail}</span>
                        </button>
                        <button
                          type="button"
                          className="project-arch-slot is-source"
                          onClick={() => canEdit && selectCardTab(project, "settings")}
                          title={displayExtSource || t("点击配置只读外部仓库路径")}
                        >
                          <span className="project-arch-slot-label">
                            <FolderTree size={12} aria-hidden="true" />
                            {t("② 外部拷贝源（只读）")}
                          </span>
                          <span className="project-arch-slot-val">
                            {displayExtSource || (extFiles.length > 0 ? t("未填路径（点此配置）") : t("无外部文件依赖"))}
                          </span>
                          <span className="project-arch-slot-sub">
                            {extFiles.length > 0
                              ? t("纯 python3 拷贝 {0} 项 · 绝不在此建 .venv", extFiles.length)
                              : t("所有模块已自包含在项目内")}
                          </span>
                        </button>
                        <div className="project-arch-slot is-output" title={`${project.slug}/outputs/`}>
                          <span className="project-arch-slot-label">
                            <Package size={12} aria-hidden="true" />
                            {t("③ 实验输出目录")}
                          </span>
                          <span className="project-arch-slot-val">{`${project.slug}/outputs/`}</span>
                          <span className="project-arch-slot-sub">{t("严格锁定在项目目录内部")}</span>
                        </div>
                      </div>

                      <div className="project-run-grid">
                        <div className="project-cmd-bar">
                          <span className="project-cmd-tag">{t("快检")}</span>
                          <code title={smokeCmd}>{smokeCmd}</code>
                          <button
                            type="button"
                            className="text-button project-cmd-copy"
                            onClick={() => void copyCommand(`${project.id}:smoke`, smokeCmd)}
                          >
                            {copiedCmdId === `${project.id}:smoke` ? <Check size={12} /> : <Copy size={12} />}
                            {copiedCmdId === `${project.id}:smoke` ? t("已复制") : t("复制")}
                          </button>
                        </div>
                        <div className="project-cmd-bar">
                          <span className="project-cmd-tag">{t("全量")}</span>
                          <code title={fullCmd}>{fullCmd}</code>
                          <button
                            type="button"
                            className="text-button project-cmd-copy"
                            onClick={() => void copyCommand(`${project.id}:full`, fullCmd)}
                          >
                            {copiedCmdId === `${project.id}:full` ? <Check size={12} /> : <Copy size={12} />}
                            {copiedCmdId === `${project.id}:full` ? t("已复制") : t("复制")}
                          </button>
                        </div>
                      </div>

                      {extFiles.length > 0 && (
                        <div className="project-ext-sync-card">
                          <div className="project-cmd-bar">
                            <span className="project-cmd-tag is-sync">{t("同步外部文件")}</span>
                            <code title={syncCmd}>{syncCmd}</code>
                            <button
                              type="button"
                              className="text-button project-cmd-copy"
                              onClick={() => void copyCommand(`${project.id}:sync`, syncCmd)}
                            >
                              {copiedCmdId === `${project.id}:sync` ? <Check size={12} /> : <Copy size={12} />}
                              {copiedCmdId === `${project.id}:sync` ? t("已复制") : t("复制")}
                            </button>
                            {!extSourceDir && canEdit && (
                              <button
                                type="button"
                                className="text-button project-cmd-copy"
                                onClick={() => selectCardTab(project, "settings")}
                              >
                                {t("去填路径 →")}
                              </button>
                            )}
                          </div>
                          <div className="project-ext-file-strip">
                            {visibleExtFiles.map((ef) => (
                              <span key={ef.dst} className="project-ext-file-pill" title={ef.reason ? `${ef.src} — ${ef.reason}` : ef.src}>
                                <FolderTree size={11} aria-hidden="true" />
                                <code>{ef.src === ef.dst ? ef.dst : `${ef.src} → ${ef.dst}`}</code>
                              </span>
                            ))}
                            {hiddenExtCount > 0 && (
                              <button
                                type="button"
                                className="project-ext-more-btn"
                                onClick={() =>
                                  setExpandedExtByProject((prev) => ({ ...prev, [project.id]: true }))
                                }
                              >
                                {t("+{0} 个文件", hiddenExtCount)}
                              </button>
                            )}
                            {extExpanded && extFiles.length > 5 && (
                              <button
                                type="button"
                                className="project-ext-more-btn"
                                onClick={() =>
                                  setExpandedExtByProject((prev) => ({ ...prev, [project.id]: false }))
                                }
                              >
                                {t("收起")}
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      <p className="project-output-hint">
                        {t("所有实验输出自动写入项目内")}{" "}
                        <code>{`${project.slug}/outputs/`}</code>
                        {extFiles.length > 0
                          ? t("；缺失的外部依赖文件会在首次运行前自动拷贝。")
                          : t("。")}
                      </p>

                      {(project.files.length > 0 || clips.length > 0) && (
                        <div className="project-file-tabs" role="tablist" aria-label={t("预览生成脚本")}>
                          {project.files.map((f) => {
                            const isOpen = activePath === f.path;
                            return (
                              <button
                                key={f.path}
                                type="button"
                                role="tab"
                                aria-selected={isOpen}
                                className={`project-file-tab ${isOpen ? "is-active" : ""}`}
                                onClick={() => toggleFilePreview(project.id, f.path)}
                              >
                                <FileCode2 size={12} aria-hidden="true" />
                                <span>{f.path}</span>
                              </button>
                            );
                          })}
                          {clips.map((c) => {
                            const isOpen = activeClipName === c.filename;
                            return (
                              <button
                                key={`clip:${c.filename}`}
                                type="button"
                                role="tab"
                                aria-selected={isOpen}
                                className={`project-file-tab is-clip ${isOpen ? "is-active" : ""}`}
                                onClick={() => toggleClipPreview(project.id, c.filename)}
                              >
                                <Database size={12} aria-hidden="true" />
                                <span>{c.filename}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {activeFile && (
                        <div className="project-code-viewer">
                          <div className="project-code-viewer-head">
                            <code>{activeFile.path}</code>
                            <button
                              type="button"
                              className="icon-button"
                              aria-label={t("关闭预览")}
                              onClick={() => toggleFilePreview(project.id, activeFile.path)}
                            >
                              <X size={13} />
                            </button>
                          </div>
                          <pre>
                            <code>{activeFile.content || t("(空文件)")}</code>
                          </pre>
                        </div>
                      )}

                      {activeClip && (
                        <div className="project-code-viewer">
                          <div className="project-code-viewer-head">
                            <code>
                              {activeClip.filename} ({formatFileSize(activeClip.total_bytes)})
                            </code>
                            <button
                              type="button"
                              className="icon-button"
                              aria-label={t("关闭预览")}
                              onClick={() => toggleClipPreview(project.id, activeClip.filename)}
                            >
                              <X size={13} />
                            </button>
                          </div>
                          <pre>
                            <code>{activeClip.preview_text || t("(空切片)")}</code>
                          </pre>
                        </div>
                      )}
                    </div>
                    );
                  })()}

                  {activeTab === "settings" && canEdit && (
                    <div className="project-settings-pane">
                      <div className="project-sep-grid">
                        <section className="project-sep-card is-runtime">
                          <div className="project-sep-head">
                            <span className="project-sep-title">
                              <Cpu size={14} aria-hidden="true" />
                              {t("① 本机运行环境（Python / GPU）")}
                            </span>
                            <button type="button" className="text-button" onClick={() => setIsManagingEnvs(true)}>
                              {t("管理环境列表 →")}
                            </button>
                          </div>
                          <label className="form-label">
                            {t("从已保存的环境列表中选择")}
                            <select
                              className="field"
                              value={
                                savedLocalEnvs.some((e) => e.command.trim() === envDraft.local_python.trim())
                                  ? envDraft.local_python.trim()
                                  : "__custom__"
                              }
                              onChange={(event) => {
                                const val = event.target.value;
                                if (val !== "__custom__") {
                                  setEnvDrafts((prev) => ({
                                    ...prev,
                                    [project.id]: { ...envDraft, local_python: val },
                                  }));
                                }
                              }}
                            >
                              {savedLocalEnvs.map((env) => (
                                <option key={env.id} value={env.command}>
                                  {`${env.name} (${envKindLabel(env.kind, locale)})`}
                                </option>
                              ))}
                              <option value="__custom__">{t("自定义命令…")}</option>
                            </select>
                          </label>
                          <label className="form-label">
                            {t("运行命令 / Python 路径")}
                            <input
                              className="field project-mono-input"
                              value={envDraft.local_python}
                              placeholder={t("如：cd ~/assignment2-systems-main && uv run、auto:wsl-uv 或 python.exe")}
                              onChange={(event) =>
                                setEnvDrafts((prev) => ({
                                  ...prev,
                                  [project.id]: { ...envDraft, local_python: event.target.value },
                                }))
                              }
                              maxLength={400}
                            />
                          </label>
                        </section>

                        <section className="project-sep-card is-source">
                          <div className="project-sep-head">
                            <span className="project-sep-title">
                              <FolderTree size={14} aria-hidden="true" />
                              {t("② 外部仓库（只读拷贝源）与分类")}
                            </span>
                            <span className="project-sep-badge is-source">{t("只读拷贝 · 不建 .venv")}</span>
                          </div>
                          <label className="form-label">
                            {t("外部仓库本机路径（填 F:\\... 时 WSL2 自动转 /mnt/f/...）")}
                            <input
                              className="field project-mono-input"
                              value={envDraft.external_source_dir}
                              placeholder={t("如：F:\\Desktop\\job\\agent\\assignment2-systems-main 或 ~/assignment2-systems-main")}
                              onChange={(event) =>
                                setEnvDrafts((prev) => ({
                                  ...prev,
                                  [project.id]: { ...envDraft, external_source_dir: event.target.value },
                                }))
                              }
                              maxLength={400}
                            />
                            {envDraft.external_source_dir.trim() &&
                              toWslPosixPath(envDraft.external_source_dir) !== envDraft.external_source_dir.trim() && (
                                <span className="project-parsed-hint">
                                  <Check size={12} aria-hidden="true" />
                                  {t("WSL2 映射：{0}", toWslPosixPath(envDraft.external_source_dir))}
                                </span>
                              )}
                          </label>
                          <div className="project-field-grid">
                            <label className="form-label">
                              {t("项目两级分类（一级领域 / 二级子类）")}
                              <select
                                className="field"
                                value={envDraft.category_id}
                                onChange={(event) =>
                                  setEnvDrafts((prev) => ({
                                    ...prev,
                                    [project.id]: { ...envDraft, category_id: event.target.value },
                                  }))
                                }
                              >
                                <option value="">{t("未分类")}</option>
                                {projectCatTree.parents.map((parent) => {
                                  const children = projectCatTree.childrenByParent.get(parent.id) ?? [];
                                  return (
                                    <optgroup key={parent.id} label={projectCatName(parent)}>
                                      <option value={parent.id}>{projectCatName(parent)}</option>
                                      {children.map((child) => (
                                        <option key={child.id} value={child.id}>
                                          {`${projectCatName(parent)} / ${projectCatName(child)}`}
                                        </option>
                                      ))}
                                    </optgroup>
                                  );
                                })}
                              </select>
                            </label>
                            <label className="form-label">
                              {t("本项目本地数据目录（可选）")}
                              <input
                                className="field project-mono-input"
                                value={envDraft.data_dir}
                                placeholder={t("例如：/path/to/data")}
                                onChange={(event) =>
                                  setEnvDrafts((prev) => ({
                                    ...prev,
                                    [project.id]: { ...envDraft, data_dir: event.target.value },
                                  }))
                                }
                                maxLength={400}
                              />
                            </label>
                          </div>
                        </section>
                      </div>
                      <div className="project-settings-actions">
                        <button type="button" className="button button-small" onClick={() => setAssemblerTarget(project)}>
                          <RefreshCw size={13} />
                          {t("用 Web AI 迭代代码")}
                        </button>
                        <button
                          type="button"
                          className="button button-small button-danger"
                          onClick={() => setDeletingProject(project)}
                        >
                          <Trash2 size={13} />
                          {t("删除项目")}
                        </button>
                        <div className="project-settings-save">
                          {savedEnvId === project.id && <span className="projects-env-badge is-ready">{t("已保存到项目")}</span>}
                          <button
                            type="button"
                            className="button button-small button-primary"
                            disabled={busyId === project.id}
                            onClick={() => void saveProjectEnv(project)}
                          >
                            {t("保存环境")}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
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
                ? t("项目「{0}」已保存，并同时导入 {1} 道配套练习题。", saved.title, addedProblems)
                : t("项目「{0}」已保存到项目库。", saved.title),
            );
            void loadProjects();
            if (addedProblems > 0) {
              void refreshLibrary().catch(() => undefined);
            }
          }}
        />
      )}

      {isOpeningCompanion && (
        <LocalCompanionModal
          projects={projects}
          defaultLocalPython={getDefaultLocalEnv(savedLocalEnvs)?.command ?? ""}
          onClose={() => setIsOpeningCompanion(false)}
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
          <p>{t("确定删除「{0}」？关联的题目和代码草稿不会受影响。", deletingProject.title)}</p>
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
