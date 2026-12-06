"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, ClipboardCheck, Copy, Download, FileCode2, FolderKanban, Plus, RefreshCw, Search, Sparkles, Terminal, Trash2 } from "lucide-react";
import { api, apiResponse, errorMessage, problemTitle, type Category, type StudyPlan, type Task } from "@/lib/api";
import { matchingCategoryIds } from "@/lib/categories";
import { useLanguage } from "@/lib/i18n";
import { CompactCategoryFilter } from "./compact-category-filter";
import { useLibrary } from "./library-provider";
import { LoadingState } from "./loading-state";
import { DifficultyBadge, ErrorNotice, Modal } from "./ui";

type ProjectModuleView = {
  task_id: string;
  module: string;
  role: string;
  title?: string;
  title_en?: string;
  status?: string;
  has_draft?: boolean;
};

type ProjectFileView = {
  path: string;
  content?: string;
  lines?: number;
  bytes?: number;
};

export type SavedProject = {
  id: string;
  slug: string;
  title: string;
  description: string;
  study_plan_id?: string | null;
  env_mode: "reuse" | "venv";
  code_source: "draft_or_solution" | "solution" | "draft_only";
  modules: ProjectModuleView[];
  files: ProjectFileView[];
  commands: Record<string, string>;
  created_at: string;
  updated_at: string;
  module_count: number;
  solved_count: number;
  draft_count: number;
};

type ProjectPreview = {
  title: string;
  slug: string;
  description: string;
  env_mode: "reuse" | "venv";
  code_source: string;
  modules: ProjectModuleView[];
  files: { path: string; lines: number; bytes: number }[];
  commands: Record<string, string>;
  file_tree: string[];
  syntax_checked_files: string[];
  module_count: number;
  solved_count: number;
  draft_count: number;
  has_experiment_entry: boolean;
};

export function ProjectAssemblerModal({
  initialProject,
  initialPlan,
  tasks,
  categories,
  plans,
  onClose,
  onSaved,
}: {
  initialProject?: SavedProject | null;
  initialPlan?: StudyPlan | null;
  tasks: Task[];
  categories: Category[];
  plans: StudyPlan[];
  onClose: () => void;
  onSaved: (project: SavedProject) => void;
}) {
  const { t, locale } = useLanguage();
  const [step, setStep] = useState<1 | 2>(1);
  const [projectName, setProjectName] = useState(
    initialProject?.title || (locale === "en" && initialPlan?.title_en) || initialPlan?.title || "",
  );
  const [goal, setGoal] = useState(
    initialProject?.description || (locale === "en" && initialPlan?.description_en) || initialPlan?.description || "",
  );
  const [studyPlanId, setStudyPlanId] = useState<string>(initialProject?.study_plan_id || initialPlan?.id || "");
  const [codeSource, setCodeSource] = useState<"draft_or_solution" | "solution" | "draft_only">(
    initialProject?.code_source || "draft_or_solution",
  );
  const [envMode, setEnvMode] = useState<"reuse" | "venv">(initialProject?.env_mode || "reuse");
  const [selectedIds, setSelectedIds] = useState<string[]>(() => {
    if (initialProject?.modules?.length) return initialProject.modules.map((m) => m.task_id).slice(0, 40);
    if (initialPlan?.items?.length) return initialPlan.items.map((i) => i.task_id).slice(0, 40);
    return [];
  });
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [isBundling, setIsBundling] = useState(false);
  const [copiedBundle, setCopiedBundle] = useState(false);
  const [bundleNotice, setBundleNotice] = useState("");

  const [rawJson, setRawJson] = useState("");
  const [preview, setPreview] = useState<ProjectPreview | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const visibleTasks = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    const catIds = categoryFilter ? matchingCategoryIds(categories, categoryFilter) : null;
    return tasks.filter((task) => {
      if (catIds && !task.category_ids.some((id) => catIds.has(id))) return false;
      if (!q) return true;
      return `${task.problem_number} ${task.title} ${task.title_en ?? ""} ${task.id}`.toLocaleLowerCase().includes(q);
    });
  }, [tasks, query, categoryFilter, categories]);

  function applyStudyPlan(planId: string) {
    setStudyPlanId(planId);
    if (!planId) return;
    const found = plans.find((p) => p.id === planId);
    if (!found) return;
    setSelectedIds(found.items.map((item) => item.task_id).slice(0, 40));
    if (!projectName.trim()) setProjectName((locale === "en" && found.title_en) || found.title);
    if (!goal.trim()) setGoal((locale === "en" && found.description_en) || found.description);
  }

  function toggleTask(taskId: string) {
    setSelectedIds((prev) =>
      prev.includes(taskId) ? prev.filter((id) => id !== taskId) : prev.length >= 40 ? prev : [...prev, taskId],
    );
  }

  async function requestPromptBundle(action: "copy" | "download") {
    if (!selectedIds.length || isBundling) return;
    setIsBundling(true);
    setError("");
    setBundleNotice("");
    try {
      const result = await api<{ filename: string; module_count: number; draft_count: number; bundle_markdown: string }>(
        "/projects/prompt-bundle",
        {
          method: "POST",
          body: JSON.stringify({
            project_name: projectName.trim(),
            study_plan_id: studyPlanId || null,
            task_ids: selectedIds,
            goal: goal.trim(),
            code_source: codeSource,
            env_mode: envMode,
          }),
        },
      );
      if (action === "copy") {
        await navigator.clipboard.writeText(result.bundle_markdown);
        setCopiedBundle(true);
        setBundleNotice(t("已复制 {0} 个模块组装包（含 {1} 份个人草稿），去 Web AI 发送后切到第 2 步粘贴 JSON。", result.module_count, result.draft_count));
        window.setTimeout(() => setCopiedBundle(false), 3000);
      } else {
        const blob = new Blob([result.bundle_markdown], { type: "text/markdown;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = result.filename;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);
        setBundleNotice(t("已下载 {0}，拖给 Web AI 后切到第 2 步粘贴返回的 JSON。", result.filename));
      }
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setIsBundling(false);
    }
  }

  async function runPreview() {
    if (!rawJson.trim() || isChecking) return;
    setIsChecking(true);
    setError("");
    setPreview(null);
    try {
      const result = await api<{ preview: ProjectPreview }>("/projects/plan?apply=false", {
        method: "POST",
        body: JSON.stringify({
          raw_text: rawJson,
          project_id: initialProject?.id ?? null,
          study_plan_id: studyPlanId || null,
        }),
      });
      setPreview(result.preview);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setIsChecking(false);
    }
  }

  async function savePlan() {
    if (!rawJson.trim() || isSaving) return;
    setIsSaving(true);
    setError("");
    try {
      const result = await api<{ project: SavedProject }>("/projects/plan?apply=true", {
        method: "POST",
        body: JSON.stringify({
          raw_text: rawJson,
          project_id: initialProject?.id ?? null,
          study_plan_id: studyPlanId || null,
        }),
      });
      onSaved(result.project);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Modal title={t(initialProject ? "用 Web AI 迭代项目" : "Web AI 组装新项目")} onClose={onClose} wide isBusy={isBundling || isChecking || isSaving}>
      <div className="form-stack">
        <div className="project-step-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={step === 1} className={`project-step-tab ${step === 1 ? "is-active" : ""}`} onClick={() => setStep(1)}>
            <span>1</span>{t("选模块并发送给 Web AI")}
          </button>
          <button type="button" role="tab" aria-selected={step === 2} className={`project-step-tab ${step === 2 ? "is-active" : ""}`} onClick={() => setStep(2)}>
            <span>2</span>{t("粘贴 JSON 校验并入库")}
          </button>
        </div>

        {step === 1 && (
          <>
            <div className="project-export-grid">
              <label className="form-label">
                {t("从题集一键带入（可选）")}
                <select className="field" value={studyPlanId} onChange={(event) => applyStudyPlan(event.target.value)}>
                  <option value="">{t("自由勾选普通题目…")}</option>
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {(locale === "en" && p.title_en) || p.title} ({p.items.length})
                    </option>
                  ))}
                </select>
              </label>
              <label className="form-label">
                {t("项目名称")}
                <input className="field" value={projectName} placeholder={t("例如：TinyStories 17M Lab")} onChange={(event) => setProjectName(event.target.value)} maxLength={120} />
              </label>
            </div>

            <label className="form-label">
              {t("实验目标")}
              <textarea className="field" rows={2} value={goal} placeholder={t("一句话说明希望 Web AI 拼出什么可运行实验（如过拟合诊断、LR 扫描、文本生成）")} onChange={(event) => setGoal(event.target.value)} maxLength={1000} />
            </label>

            <div className="project-env-row">
              <span className="project-env-label">{t("本地环境")}</span>
              <button type="button" className={`project-pill ${envMode === "reuse" ? "is-active" : ""}`} onClick={() => setEnvMode("reuse")}>
                {t("复用当前 Python / Conda（推荐）")}
              </button>
              <button type="button" className={`project-pill ${envMode === "venv" ? "is-active" : ""}`} onClick={() => setEnvMode("venv")}>
                {t("独立 .venv")}
              </button>
              <select className="field project-source-select" aria-label={t("代码来源")} value={codeSource} onChange={(event) => setCodeSource(event.target.value as "draft_or_solution" | "solution" | "draft_only")}>
                <option value="draft_or_solution">{t("优先我的草稿（未写用参考解）")}</option>
                <option value="solution">{t("全部使用参考解")}</option>
                <option value="draft_only">{t("仅导出我的草稿")}</option>
              </select>
            </div>

            <div className="project-picker-stack">
              <div className="project-picker-header">
                <label className="search-field project-picker-search">
                  <Search size={14} aria-hidden="true" />
                  <input type="search" value={query} placeholder={t("筛选题目…")} onChange={(event) => setQuery(event.target.value)} />
                </label>
                <div className="project-picker-actions">
                  <span className="muted">{t("已选 {0} / 40", selectedIds.length)}</span>
                  <button type="button" className="text-button" onClick={() => setSelectedIds([])}>{t("清空")}</button>
                </div>
              </div>
              <CompactCategoryFilter categories={categories} value={categoryFilter} onChange={setCategoryFilter} />
              <div className="project-task-list">
                {visibleTasks.slice(0, 100).map((task) => {
                  const checked = selectedSet.has(task.id);
                  const hasDraft = Boolean(task.progress.draft_updated_at);
                  return (
                    <label key={task.id} className={`project-task-row ${checked ? "is-checked" : ""}`}>
                      <input type="checkbox" checked={checked} onChange={() => toggleTask(task.id)} />
                      <span className="project-task-title">#{task.problem_number} {problemTitle(task, locale)}</span>
                      <span className="project-task-badges">
                        {task.progress.status === "solved" && <span className="study-code-pill is-solved"><Check size={11} />{t("已通过")}</span>}
                        {hasDraft && <span className="study-code-pill is-draft">{t("有草稿")}</span>}
                        <DifficultyBadge difficulty={task.difficulty} />
                      </span>
                    </label>
                  );
                })}
                {!visibleTasks.length && <p className="muted project-task-empty">{t("没有匹配的题目")}</p>}
              </div>
            </div>

            {bundleNotice && <p className="project-notice" role="status">{bundleNotice}</p>}
            <ErrorNotice message={error} />
            <div className="modal-actions">
              <button type="button" className="button" onClick={() => void requestPromptBundle("download")} disabled={!selectedIds.length || isBundling}>
                <Download size={15} />{t("下载 .md 文件")}
              </button>
              <button type="button" className="button button-primary" onClick={() => void requestPromptBundle("copy")} disabled={!selectedIds.length || isBundling}>
                {copiedBundle ? <ClipboardCheck size={15} /> : <Copy size={15} />}
                {copiedBundle ? t("已复制给 Web AI") : t("一键复制给 Web AI")}
              </button>
              <button type="button" className="button" onClick={() => setStep(2)}>
                {t("下一步：粘贴 JSON →")}
              </button>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <p className="muted project-export-intro">
              {t("直接粘贴 Web AI 返回的完整回复（支持带 ```json 代码块），TorchCode 会自动校验任务引用、文件路径安全与 Python 语法。")}
            </p>
            <textarea
              className="field project-json-input"
              rows={10}
              value={rawJson}
              placeholder={'{\n  "schema_version": "torchcode-project-plan/v1",\n  "title": "TinyStories 17M Lab",\n  "modules": [...],\n  "files": [{"path": "experiment.py", "content": "..."}]\n}'}
              onChange={(event) => { setRawJson(event.target.value); setPreview(null); }}
            />
            {preview && (
              <div className="project-preview-box">
                <div className="project-preview-head">
                  <strong><Check size={15} />{preview.title}</strong>
                  <span className="muted">
                    {t("{0} 个模块 · {1} 个脚本文件 · AST 语法全通过", preview.module_count, preview.files.length)}
                  </span>
                </div>
                <div className="project-preview-tree">
                  {preview.file_tree.map((entry) => (
                    <code key={entry}>{entry}</code>
                  ))}
                </div>
              </div>
            )}
            <ErrorNotice message={error} />
            <div className="modal-actions">
              <button type="button" className="button" onClick={() => setStep(1)}>{t("← 返回选模块")}</button>
              <button type="button" className="button" onClick={() => void runPreview()} disabled={!rawJson.trim() || isChecking}>
                <Sparkles size={15} />{isChecking ? t("校验中…") : t("预览校验")}
              </button>
              <button type="button" className="button button-primary" onClick={() => void savePlan()} disabled={!rawJson.trim() || isSaving}>
                <FolderKanban size={15} />{isSaving ? t("保存中…") : t("保存到项目库")}
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

export function ProjectsLibrary() {
  const { t, locale } = useLanguage();
  const { account, tasks, categories, study_plans: plans = [] } = useLibrary();
  const [projects, setProjects] = useState<SavedProject[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [assemblerTarget, setAssemblerTarget] = useState<SavedProject | null | undefined>(undefined);
  const [deletingProject, setDeletingProject] = useState<SavedProject | null>(null);
  const [busyId, setBusyId] = useState("");
  const canEdit = account?.role !== "guest";

  const loadProjects = useCallback(async () => {
    setIsLoading(true);
    setError("");
    try {
      const data = await api<{ projects: SavedProject[] }>("/projects");
      setProjects(data.projects || []);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  async function exportProject(project: SavedProject) {
    setBusyId(project.id);
    setError("");
    try {
      const response = await apiResponse(`/projects/${encodeURIComponent(project.id)}/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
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
      <header className="study-heading">
        <div>
          <h1>{t("项目库")}</h1>
          <p>{t("把题集或任意普通题交由 Web AI 组装成蓝图沉淀在此，实时同步你的最新草稿并随时导出即跑。")}</p>
        </div>
        {canEdit && (
          <div className="study-heading-actions">
            <button type="button" className="button button-primary" onClick={() => setAssemblerTarget(null)}>
              <Plus size={16} />{t("Web AI 组装新项目")}
            </button>
          </div>
        )}
      </header>

      <ErrorNotice message={error} onRetry={() => void loadProjects()} />
      {isLoading && <LoadingState />}

      {!isLoading && !projects.length && !error && (
        <section className="projects-empty-card">
          <span className="study-emblem"><FolderKanban size={24} /></span>
          <h2>{t("还没有沉淀的实战项目")}</h2>
          <p>{t("选一套题集（例如 7.2 TinyStories）或任意几道普通题 → 一键复制给 Web AI → 把返回的 JSON 贴回保存，以后随时导出即跑。")}</p>
          {canEdit && (
            <button type="button" className="button button-primary" onClick={() => setAssemblerTarget(null)}>
              <Sparkles size={15} />{t("开始组装第一个项目")}
            </button>
          )}
        </section>
      )}

      {!isLoading && projects.length > 0 && (
        <div className="projects-grid">
          {projects.map((project) => {
            const pct = project.module_count ? Math.round((project.solved_count / project.module_count) * 100) : 0;
            return (
              <article className="project-card" key={project.id}>
                <div className="project-card-top">
                  <div className="project-card-title-group">
                    <span className="project-card-icon"><FolderKanban size={18} /></span>
                    <div>
                      <h2>{project.title}</h2>
                      <div className="project-card-meta">
                        <code>{project.slug}/</code>
                        <span>·</span>
                        <span>{project.env_mode === "venv" ? ".venv" : t("复用本机环境")}</span>
                      </div>
                    </div>
                  </div>
                  {canEdit && (
                    <button
                      type="button"
                      className="icon-button danger"
                      aria-label={t("删除项目")}
                      title={t("删除项目")}
                      onClick={() => setDeletingProject(project)}
                    >
                      <Trash2 size={15} />
                    </button>
                  )}
                </div>

                {project.description && <p className="project-card-desc">{project.description}</p>}

                <div className="study-summary-progress">
                  <div className="study-summary-stats">
                    <span>{t("{0} / {1} 模块已通过", project.solved_count, project.module_count)}</span>
                    <span>{t("{0} 份实时草稿", project.draft_count)}</span>
                  </div>
                  <div className="study-card-bar" aria-hidden="true">
                    <div className={`study-card-bar-fill${project.solved_count === project.module_count && project.module_count > 0 ? " is-complete" : ""}`} style={{ width: `${pct}%` }} />
                  </div>
                </div>

                <div className="project-card-chips">
                  {project.files.map((f) => (
                    <span key={f.path} className="study-code-pill is-draft">
                      <FileCode2 size={11} />{f.path}
                    </span>
                  ))}
                  {project.modules.slice(0, 4).map((m) => (
                    <Link key={m.task_id} href={`/problems/${encodeURIComponent(m.task_id)}`} className={`study-code-pill ${m.status === "solved" ? "is-solved" : "is-neutral"}`}>
                      {m.module}
                    </Link>
                  ))}
                  {project.modules.length > 4 && <span className="study-code-pill is-neutral">+{project.modules.length - 4}</span>}
                </div>

                <div className="project-card-cmd">
                  <Terminal size={13} aria-hidden="true" />
                  <code>{project.commands?.smoke || "python run.py smoke"}</code>
                </div>

                <div className="project-card-actions">
                  <button
                    type="button"
                    className="button button-primary"
                    disabled={busyId === project.id}
                    onClick={() => void exportProject(project)}
                  >
                    <Download size={15} />{busyId === project.id ? t("正在打包…") : t("导出即跑 (.zip)")}
                  </button>
                  {canEdit && (
                    <button
                      type="button"
                      className="button"
                      onClick={() => setAssemblerTarget(project)}
                    >
                      <RefreshCw size={14} />{t("Web AI 迭代")}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {assemblerTarget !== undefined && (
        <ProjectAssemblerModal
          initialProject={assemblerTarget}
          tasks={tasks}
          categories={categories}
          plans={plans}
          onClose={() => setAssemblerTarget(undefined)}
          onSaved={() => {
            setAssemblerTarget(undefined);
            void loadProjects();
          }}
        />
      )}

      {deletingProject && (
        <Modal title={t("删除项目")} onClose={() => setDeletingProject(null)} isBusy={busyId === deletingProject.id}>
          <p>{t("确定删除「{0}」？关联的题目和代码草稿不会受影响。", deletingProject.title)}</p>
          <div className="modal-actions">
            <button type="button" className="button" onClick={() => setDeletingProject(null)}>{t("取消")}</button>
            <button type="button" className="button button-danger" disabled={busyId === deletingProject.id} onClick={() => void confirmDelete()}>{t("删除")}</button>
          </div>
        </Modal>
      )}
    </main>
  );
}
