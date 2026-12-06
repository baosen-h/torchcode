"use client";

import Link from "next/link";
import { ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Copy,
  Database,
  Download,
  Eye,
  FileCode2,
  FolderKanban,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Sparkles,
  Terminal,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { api, apiResponse, errorMessage, problemTitle, type Category, type StudyPlan, type Task } from "@/lib/api";
import { matchingCategoryIds } from "@/lib/categories";
import { useLanguage } from "@/lib/i18n";
import { CompactCategoryFilter } from "./compact-category-filter";
import { useLibrary } from "./library-provider";
import { LoadingState } from "./loading-state";
import { DifficultyBadge, ErrorNotice, Modal } from "./ui";

export const LOCAL_PYTHON_KEY = "torchcode:local_python";
const MAX_DATA_CLIP_BYTES = 4096;

type DataMode = "none" | "synthetic" | "real";

type DataClipDraft = {
  filename: string;
  total_bytes: number;
  preview_text: string;
  local_path: string;
};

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
  data_mode?: DataMode;
  data_dir?: string;
  data_clips?: DataClipDraft[];
  local_python?: string;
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

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function readLocalPref(key: string): string {
  try {
    return window.localStorage.getItem(key) || "";
  } catch {
    return "";
  }
}

function extractPythonExecutable(raw: string): string {
  const text = (raw || "").trim().replace(/\r?\n/g, " ");
  if (!text) return "";
  const winAct = text.match(/([A-Za-z]:[\\/][^"';)>\r\n]+?)[\\/]Scripts[\\/](?:Activate\.ps1|activate(?:\.bat)?)/i);
  if (winAct) return `${winAct[1].trim().replace(/^["']|["']$/g, "").replace(/\//g, "\\").replace(/\\+$/, "")}\\Scripts\\python.exe`;
  const posixAct = text.match(/(\/[^\s"';)>\r\n]+?)\/bin\/activate\b/);
  if (posixAct) return `${posixAct[1].replace(/\/+$/, "")}/bin/python`;
  const winPy = text.match(/([A-Za-z]:[\\/][^"';)>\r\n]+?python(?:\d+(?:\.\d+)?)?\.exe)/i);
  if (winPy) return winPy[1].trim().replace(/^["']|["']$/g, "").replace(/\//g, "\\");
  const posixPy = text.match(/(\/[^\s"';)>\r\n]+?\/python(?:\d+(?:\.\d+)?)?)\b/);
  if (posixPy) return posixPy[1].trim();
  if (/[;>()&]/.test(text)) return "";
  return text.replace(/^["']|["']$/g, "");
}

async function readBrowserClip(file: File): Promise<string> {
  const slice = file.slice(0, MAX_DATA_CLIP_BYTES);
  const buffer = await slice.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let nonPrintable = 0;
  for (let i = 0; i < Math.min(bytes.length, 512); i++) {
    const b = bytes[i];
    if (b === 0 || b < 9 || (b > 13 && b < 32)) nonPrintable++;
  }
  if (bytes.length > 0 && nonPrintable / Math.min(bytes.length, 512) > 0.15) {
    const hexHead = Array.from(bytes.slice(0, 64))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join(" ");
    return `[binary file preview, first ${Math.min(bytes.length, 64)} bytes hex]\n${hexHead}`;
  }
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  return text.replace(/\u0000/g, "").slice(0, 4000);
}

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
  const [localPython, setLocalPython] = useState(initialProject?.local_python || "");
  const [dataMode, setDataMode] = useState<DataMode>(initialProject?.data_mode || "synthetic");
  const [dataClips, setDataClips] = useState<DataClipDraft[]>(() => initialProject?.data_clips || []);
  const [dataLocalPath, setDataLocalPath] = useState(initialProject?.data_dir || "");
  const [expandedClipName, setExpandedClipName] = useState("");
  const clipInputRef = useRef<HTMLInputElement>(null);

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
    const filtered = tasks.filter((task) => {
      if (catIds && !task.category_ids.some((id) => catIds.has(id))) return false;
      if (!q) return true;
      return `${task.problem_number} ${task.title} ${task.title_en ?? ""} ${task.id}`.toLocaleLowerCase().includes(q);
    });
    return filtered.sort((a, b) => Number(selectedSet.has(b.id)) - Number(selectedSet.has(a.id)));
  }, [tasks, query, categoryFilter, categories, selectedSet]);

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

  async function handleSelectDataFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length) return;
    setError("");
    try {
      const readList = await Promise.all(
        files.slice(0, 8).map(async (file) => ({
          filename: file.name,
          total_bytes: file.size,
          preview_text: await readBrowserClip(file),
          local_path: "",
        })),
      );
      setDataClips((prev) => {
        const byName = new Map(prev.map((item) => [item.filename, item]));
        for (const clip of readList) byName.set(clip.filename, clip);
        return Array.from(byName.values()).slice(0, 8);
      });
      if (readList.length > 0) setExpandedClipName(readList[0].filename);
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  async function requestPromptBundle(action: "copy" | "download") {
    if (!selectedIds.length || isBundling) return;
    setIsBundling(true);
    setError("");
    setBundleNotice("");
    try {
      const dirClean = dataLocalPath.trim();
      const clipsPayload =
        dataMode === "real"
          ? dataClips.map((clip) => ({
              filename: clip.filename,
              total_bytes: clip.total_bytes,
              preview_text: clip.preview_text,
              local_path: clip.local_path.trim(),
            }))
          : [];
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
            data_mode: dataMode,
            data_dir: dataMode === "real" ? dirClean : "",
            data_clips: clipsPayload,
            local_python: localPython.trim(),
          }),
        },
      );
      if (initialProject?.id) {
        void api(`/projects/${encodeURIComponent(initialProject.id)}`, {
          method: "PATCH",
          body: JSON.stringify({
            data_mode: dataMode,
            data_dir: dataMode === "real" ? dirClean : "",
            data_clips: clipsPayload,
            local_python: localPython.trim(),
          }),
        }).catch(() => undefined);
      }
      if (action === "copy") {
        await navigator.clipboard.writeText(result.bundle_markdown);
        setCopiedBundle(true);
        setBundleNotice(t("已复制 {0} 个模块组装包（含 {1} 份个人草稿），去 Web AI 发送后直接贴回下方。", result.module_count, result.draft_count));
        setStep(2);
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
      const dirClean = dataLocalPath.trim();
      const clipsPayload =
        dataMode === "real"
          ? dataClips.map((clip) => ({
              filename: clip.filename,
              total_bytes: clip.total_bytes,
              preview_text: clip.preview_text,
              local_path: clip.local_path.trim(),
            }))
          : [];
      const result = await api<{ project: SavedProject }>("/projects/plan?apply=true", {
        method: "POST",
        body: JSON.stringify({
          raw_text: rawJson,
          project_id: initialProject?.id ?? null,
          study_plan_id: studyPlanId || null,
          data_mode: dataMode,
          data_dir: dataMode === "real" ? dirClean : "",
          data_clips: clipsPayload,
          local_python: localPython.trim(),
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
            <div className="project-assembler-cols">
              <div className="project-assembler-col">
                <div className="project-export-grid">
                  <label className="form-label">
                    {t("从题集带入")}
                    <select className="field" value={studyPlanId} onChange={(event) => applyStudyPlan(event.target.value)}>
                      <option value="">{t("自由选普通题…")}</option>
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
                  <textarea className="field" rows={2} value={goal} placeholder={t("一句话说明想拼出的可运行实验")} onChange={(event) => setGoal(event.target.value)} maxLength={1000} />
                </label>

                <div className="project-picker-stack">
                  <div className="project-picker-header">
                    <label className="search-field project-picker-search">
                      <Search size={14} aria-hidden="true" />
                      <input type="search" value={query} placeholder={t("筛选题目（已选置顶）…")} onChange={(event) => setQuery(event.target.value)} />
                    </label>
                    <div className="project-picker-actions">
                      <span className="muted">{t("已选 {0}/40", selectedIds.length)}</span>
                      <button type="button" className="text-button" onClick={() => setSelectedIds([])}>{t("清空")}</button>
                    </div>
                  </div>
                  <CompactCategoryFilter categories={categories} value={categoryFilter} onChange={setCategoryFilter} />
                  <div className="project-task-list project-task-list-tall">
                    {visibleTasks.slice(0, 100).map((task) => {
                      const checked = selectedSet.has(task.id);
                      const hasDraft = Boolean(task.progress.draft_updated_at);
                      return (
                        <label key={task.id} className={`project-task-row ${checked ? "is-checked" : ""}`}>
                          <input type="checkbox" checked={checked} onChange={() => toggleTask(task.id)} />
                          <span className="project-task-title">#{task.problem_number} {problemTitle(task, locale)}</span>
                          <span className="project-task-badges">
                            {task.progress.status === "solved" && <span className="study-code-pill is-solved"><Check size={11} />{t("已通过")}</span>}
                            {hasDraft && <span className="study-code-pill is-draft">{t("草稿")}</span>}
                            <DifficultyBadge difficulty={task.difficulty} />
                          </span>
                        </label>
                      );
                    })}
                    {!visibleTasks.length && <p className="muted project-task-empty">{t("没有匹配的题目")}</p>}
                  </div>
                </div>
              </div>

              <div className="project-assembler-col">
                <div className="project-data-box">
                  <div className="project-env-row">
                    <span className="project-env-label"><Database size={13} aria-hidden="true" />{t("数据模式")}</span>
                    <button type="button" className={`project-pill ${dataMode === "none" ? "is-active" : ""}`} onClick={() => setDataMode("none")}>
                      {t("无数据")}
                    </button>
                    <button type="button" className={`project-pill ${dataMode === "synthetic" ? "is-active" : ""}`} onClick={() => setDataMode("synthetic")}>
                      {t("模拟数据")}
                    </button>
                    <button type="button" className={`project-pill ${dataMode === "real" ? "is-active" : ""}`} onClick={() => setDataMode("real")}>
                      {t("真实数据")}
                    </button>
                  </div>
                  {dataMode === "real" && (
                    <div className="project-data-real">
                      <div className="project-data-real-row">
                        <input
                          ref={clipInputRef}
                          type="file"
                          multiple
                          className="visually-hidden"
                          onChange={(event) => void handleSelectDataFiles(event)}
                        />
                        <button type="button" className="button button-small" onClick={() => clipInputRef.current?.click()}>
                          <Upload size={13} />{dataClips.length ? t("添加文件 ({0}/8)", dataClips.length) : t("选数据文件（可多选）")}
                        </button>
                        <input
                          className="field project-data-path-input"
                          value={dataLocalPath}
                          placeholder={t("本地数据目录（可选，如 F:\\...\\data）")}
                          onChange={(event) => setDataLocalPath(event.target.value)}
                          maxLength={400}
                        />
                      </div>
                      {dataClips.length > 0 ? (
                        <div className="project-data-clip-list">
                          {dataClips.map((clip) => {
                            const isPreviewOpen = expandedClipName === clip.filename;
                            return (
                              <div className="project-data-clip-card" key={clip.filename}>
                                <div className="project-data-clip-chip">
                                  <button
                                    type="button"
                                    className="project-data-clip-toggle"
                                    aria-expanded={isPreviewOpen}
                                    onClick={() => setExpandedClipName(isPreviewOpen ? "" : clip.filename)}
                                  >
                                    <Eye size={13} aria-hidden="true" />
                                    <span>
                                      <strong>{clip.filename}</strong> · {formatFileSize(clip.total_bytes)}
                                    </span>
                                    {isPreviewOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                                  </button>
                                  <button
                                    type="button"
                                    className="icon-button"
                                    aria-label={t("移除样本")}
                                    onClick={() => {
                                      setDataClips((prev) => prev.filter((item) => item.filename !== clip.filename));
                                      if (isPreviewOpen) setExpandedClipName("");
                                    }}
                                  >
                                    <X size={13} />
                                  </button>
                                </div>
                                {isPreviewOpen && (
                                  <pre className="project-data-clip-preview"><code>{clip.preview_text || t("(空切片)")}</code></pre>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="muted project-data-hint">
                          {t("每个文件仅本地截取前 4 KB（0 上传）；点击文件名可预览切片。")}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <label className="form-label">
                  {t("本机 Python / 激活命令（可选）")}
                  <input
                    className="field project-mono-input"
                    value={localPython}
                    placeholder={t("粘贴 python.exe 路径或 Activate.ps1 激活命令")}
                    onChange={(event) => setLocalPython(event.target.value)}
                    maxLength={400}
                  />
                  {localPython.trim() && extractPythonExecutable(localPython) && extractPythonExecutable(localPython) !== localPython.trim() && (
                    <span className="project-parsed-hint">
                      <Check size={12} aria-hidden="true" />
                      {t("已自动解析 Python：{0}", extractPythonExecutable(localPython))}
                    </span>
                  )}
                </label>

                <details className="project-advanced-details">
                  <summary>{t("更多选项（环境策略 · 代码来源）")}</summary>
                  <div className="project-advanced-body">
                    <div className="project-env-row">
                      <button type="button" className={`project-pill ${envMode === "reuse" ? "is-active" : ""}`} onClick={() => setEnvMode("reuse")}>
                        {t("复用当前环境（推荐）")}
                      </button>
                      <button type="button" className={`project-pill ${envMode === "venv" ? "is-active" : ""}`} onClick={() => setEnvMode("venv")}>
                        {t("独立 .venv")}
                      </button>
                    </div>
                    <select className="field" aria-label={t("代码来源")} value={codeSource} onChange={(event) => setCodeSource(event.target.value as "draft_or_solution" | "solution" | "draft_only")}>
                      <option value="draft_or_solution">{t("优先我的草稿（未写用参考解）")}</option>
                      <option value="solution">{t("全部使用参考解")}</option>
                      <option value="draft_only">{t("仅导出我的草稿")}</option>
                    </select>
                  </div>
                </details>
              </div>
            </div>

            {bundleNotice && <p className="project-notice" role="status">{bundleNotice}</p>}
            <ErrorNotice message={error} />
            <div className="modal-actions">
              <button type="button" className="button" onClick={() => void requestPromptBundle("download")} disabled={!selectedIds.length || isBundling}>
                <Download size={15} />{t("下载 .md")}
              </button>
              <button type="button" className="button button-primary" onClick={() => void requestPromptBundle("copy")} disabled={!selectedIds.length || isBundling}>
                {copiedBundle ? <ClipboardCheck size={15} /> : <Copy size={15} />}
                {copiedBundle ? t("已复制给 Web AI") : t("复制给 Web AI 并去第 2 步 →")}
              </button>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            {bundleNotice && <p className="project-notice" role="status">{bundleNotice}</p>}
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
  const [activeFileByProject, setActiveFileByProject] = useState<Record<string, string>>({});
  const [activeClipByProject, setActiveClipByProject] = useState<Record<string, string>>({});
  const [envOpenProjectId, setEnvOpenProjectId] = useState("");
  const [envDrafts, setEnvDrafts] = useState<Record<string, { local_python: string; data_dir: string }>>({});
  const [savedEnvId, setSavedEnvId] = useState("");
  const [copiedCmdId, setCopiedCmdId] = useState("");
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

  function openProjectEnv(project: SavedProject) {
    if (envOpenProjectId === project.id) {
      setEnvOpenProjectId("");
      return;
    }
    setEnvDrafts((prev) => ({
      ...prev,
      [project.id]: {
        local_python: project.local_python || readLocalPref(LOCAL_PYTHON_KEY),
        data_dir: project.data_dir || "",
      },
    }));
    setEnvOpenProjectId(project.id);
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
          data_dir: draft.data_dir.trim(),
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
      <header className="study-heading projects-heading">
        <div>
          <h1>{t("项目库")}</h1>
          <p>{t("用 Web AI 将题集或单题拼成可运行项目，导出即跑。")}</p>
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
          <p>{t("选题集或单题 → 一键复制给 Web AI → 贴回 JSON 入库，随时导出本地运行。")}</p>
          {canEdit && (
            <button type="button" className="button button-primary" onClick={() => setAssemblerTarget(null)}>
              <Sparkles size={15} />{t("开始组装第一个项目")}
            </button>
          )}
        </section>
      )}

      {!isLoading && projects.length > 0 && (
        <div className="projects-list">
          {projects.map((project) => {
            const pct = project.module_count ? Math.round((project.solved_count / project.module_count) * 100) : 0;
            const hasLocalPython = Boolean(extractPythonExecutable(project.local_python || ""));
            const smokeCmd = hasLocalPython ? ".\\run smoke" : (project.commands?.smoke || "python run.py smoke");
            const fullCmd = hasLocalPython ? ".\\run full" : (project.commands?.full || "python run.py full");
            const activePath = activeFileByProject[project.id] || "";
            const activeFile = project.files.find((f) => f.path === activePath) || null;
            const clips = project.data_clips || [];
            const activeClipName = activeClipByProject[project.id] || "";
            const activeClip = clips.find((c) => c.filename === activeClipName) || null;
            const isEnvOpen = envOpenProjectId === project.id;
            const envDraft = envDrafts[project.id] || {
              local_python: project.local_python || "",
              data_dir: project.data_dir || "",
            };
            return (
              <article className="project-row" key={project.id}>
                <div className="project-row-head">
                  <div className="project-row-title-block">
                    <span className="project-row-icon"><FolderKanban size={17} /></span>
                    <div className="project-row-title-meta">
                      <div className="project-row-title-line">
                        <h2>{project.title}</h2>
                        <code className="project-row-slug">{project.slug}/</code>
                        {project.data_mode === "real" && (
                          <span className="projects-env-badge is-ready">
                            {t("真实数据 ({0})", clips.length)}
                          </span>
                        )}
                      </div>
                      <div className="project-row-stats">
                        <span>{t("{0} / {1} 模块已通过", project.solved_count, project.module_count)}</span>
                        <span>·</span>
                        <span>{t("{0} 份实时草稿", project.draft_count)}</span>
                        <span className="project-inline-bar" aria-hidden="true">
                          <span className={`project-inline-bar-fill${pct === 100 && project.module_count > 0 ? " is-complete" : ""}`} style={{ width: `${pct}%` }} />
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="project-row-actions">
                    <button
                      type="button"
                      className="button button-primary"
                      disabled={busyId === project.id}
                      onClick={() => void exportProject(project)}
                    >
                      <Download size={14} />{busyId === project.id ? t("正在打包…") : t("导出即跑 (.zip)")}
                    </button>
                    {canEdit && (
                      <>
                        <button type="button" className="button" onClick={() => setAssemblerTarget(project)}>
                          <RefreshCw size={14} />{t("Web AI 迭代")}
                        </button>
                        <button
                          type="button"
                          className={`icon-button ${isEnvOpen || hasLocalPython ? "is-env-active" : ""}`}
                          aria-label={t("配置本项目 Python 与数据路径")}
                          title={t("配置本项目 Python 与数据路径")}
                          aria-expanded={isEnvOpen}
                          onClick={() => openProjectEnv(project)}
                        >
                          <Settings2 size={15} />
                        </button>
                        <button
                          type="button"
                          className="icon-button danger"
                          aria-label={t("删除项目")}
                          title={t("删除项目")}
                          onClick={() => setDeletingProject(project)}
                        >
                          <Trash2 size={15} />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {project.description && <p className="project-row-desc">{project.description}</p>}

                {isEnvOpen && (
                  <div className="project-inline-env">
                    <div className="projects-env-fields">
                      <label className="form-label">
                        {t("本项目 Python 路径（写入 run.cmd 免激活）")}
                        <input
                          className="field"
                          value={envDraft.local_python}
                          placeholder="F:\Desktop\job\agent\assignment1-basics\.venv\Scripts\python.exe"
                          onChange={(event) =>
                            setEnvDrafts((prev) => ({
                              ...prev,
                              [project.id]: { ...envDraft, local_python: event.target.value },
                            }))
                          }
                          maxLength={400}
                        />
                      </label>
                      <label className="form-label">
                        {t("本项目本地数据目录（可选）")}
                        <input
                          className="field"
                          value={envDraft.data_dir}
                          placeholder="F:\Desktop\job\agent\assignment1-basics\data"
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
                    <div className="project-inline-env-actions">
                      {savedEnvId === project.id && <span className="projects-env-badge is-ready">{t("已保存到项目")}</span>}
                      <button type="button" className="button button-small" onClick={() => setEnvOpenProjectId("")}>{t("收起")}</button>
                      <button type="button" className="button button-small button-primary" disabled={busyId === project.id} onClick={() => void saveProjectEnv(project)}>
                        {t("保存环境")}
                      </button>
                    </div>
                  </div>
                )}

                <div className="project-row-body">
                  <div className="project-section">
                    <span className="project-section-label">{t("包含模块 ({0})", project.modules.length)}</span>
                    <ul className="project-module-list">
                      {project.modules.map((m) => {
                        const label = (locale === "en" && m.title_en) || m.title || m.role || m.module;
                        const dotClass = m.status === "solved" ? "is-solved" : m.has_draft ? "is-draft" : "is-todo";
                        return (
                          <li key={m.task_id}>
                            <Link
                              href={`/problems/${encodeURIComponent(m.task_id)}?returnTo=${encodeURIComponent("/projects")}`}
                              className="project-module-link"
                            >
                              <span className={`project-module-dot ${dotClass}`} aria-hidden="true" />
                              <span className="project-module-name">{label}</span>
                              {m.has_draft && <span className="project-module-draft">{t("草稿")}</span>}
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  </div>

                  <div className="project-section">
                    <span className="project-section-label">{t("生成脚本、数据切片与运行命令")}</span>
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
                          <button type="button" className="icon-button" aria-label={t("关闭预览")} onClick={() => toggleFilePreview(project.id, activeFile.path)}>
                            <X size={13} />
                          </button>
                        </div>
                        <pre><code>{activeFile.content || t("(空文件)")}</code></pre>
                      </div>
                    )}
                    {activeClip && (
                      <div className="project-code-viewer">
                        <div className="project-code-viewer-head">
                          <code>{activeClip.filename} ({formatFileSize(activeClip.total_bytes)})</code>
                          <button type="button" className="icon-button" aria-label={t("关闭预览")} onClick={() => toggleClipPreview(project.id, activeClip.filename)}>
                            <X size={13} />
                          </button>
                        </div>
                        <pre><code>{activeClip.preview_text || t("(空切片)")}</code></pre>
                      </div>
                    )}
                    <div className="project-cmd-grid">
                      <div className="project-cmd-bar">
                        <Terminal size={13} aria-hidden="true" />
                        <code>{smokeCmd}</code>
                        <button
                          type="button"
                          className="text-button project-cmd-copy"
                          onClick={() => void copyCommand(`${project.id}:smoke`, smokeCmd)}
                        >
                          {copiedCmdId === `${project.id}:smoke` ? <Check size={12} /> : <Copy size={12} />}
                          {copiedCmdId === `${project.id}:smoke` ? t("已复制") : t("快检")}
                        </button>
                      </div>
                      <div className="project-cmd-bar">
                        <Terminal size={13} aria-hidden="true" />
                        <code>{fullCmd}</code>
                        <button
                          type="button"
                          className="text-button project-cmd-copy"
                          onClick={() => void copyCommand(`${project.id}:full`, fullCmd)}
                        >
                          {copiedCmdId === `${project.id}:full` ? <Check size={12} /> : <Copy size={12} />}
                          {copiedCmdId === `${project.id}:full` ? t("已复制") : t("全量")}
                        </button>
                      </div>
                    </div>
                  </div>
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
