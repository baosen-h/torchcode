"use client";

import Link from "next/link";
import { ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Copy,
  Cpu,
  Database,
  Download,
  Eye,
  FileCode2,
  FileText,
  FileUp,
  FolderKanban,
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
  Upload,
  X,
} from "lucide-react";
import { api, apiResponse, errorMessage, problemTitle, type Category, type StudyPlan, type Task } from "@/lib/api";
import { matchingCategoryIds } from "@/lib/categories";
import { documentTitle, type DocumentLibrary, type DocumentProjectSource, type StoredDocument } from "@/lib/documents";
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
  extractFolderContext,
  readContextFile,
  type FolderCandidateFile,
  type RepoContextFile,
} from "@/lib/repo-context";
import { CompactCategoryFilter } from "./compact-category-filter";
import { useLibrary } from "./library-provider";
import { LoadingState } from "./loading-state";
import { LocalEnvsModal } from "./local-envs-modal";
import {
  ProblemQualityBadge,
  ProblemQualityMissingLine,
  QualitySummaryBanner,
  type PackQualitySummary,
  type ProblemQualityReport,
} from "./problem-quality-bar";
import { DifficultyBadge, ErrorNotice, Modal } from "./ui";

export const LOCAL_PYTHON_KEY = "torchcode:local_python";
export const EXTERNAL_SOURCE_DIR_KEY = "torchcode:external_source_dir";
const MAX_DATA_CLIP_BYTES = 4096;

type DataMode = "none" | "synthetic" | "real";
type CreationMode = "from_content" | "existing_tasks";
type ProjectCardTab = "modules" | "scripts" | "settings";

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

export type ProjectCategory = {
  id: string;
  name_zh: string;
  name_en: string;
  parent_id?: string | null;
};

type ExternalFileSpec = {
  src: string;
  dst: string;
  reason?: string;
};

export type SavedProject = {
  id: string;
  slug: string;
  title: string;
  description: string;
  study_plan_id?: string | null;
  category_id?: string | null;
  env_mode: "reuse" | "venv";
  code_source: "draft_or_solution" | "solution" | "draft_only";
  data_mode?: DataMode;
  data_dir?: string;
  data_clips?: DataClipDraft[];
  local_python?: string;
  external_source_dir?: string;
  external_files?: ExternalFileSpec[];
  modules: ProjectModuleView[];
  files: ProjectFileView[];
  commands: Record<string, string>;
  created_at: string;
  updated_at: string;
  module_count: number;
  solved_count: number;
  draft_count: number;
};

type NewProblemSummary = {
  key: string;
  task_id: string;
  title: string;
  title_en?: string;
  difficulty?: string;
  quality?: ProblemQualityReport | null;
};

type ProjectPreview = {
  title: string;
  slug: string;
  description: string;
  env_mode: "reuse" | "venv";
  code_source: string;
  modules: ProjectModuleView[];
  files: { path: string; lines: number; bytes: number }[];
  external_files?: ExternalFileSpec[];
  commands: Record<string, string>;
  file_tree: string[];
  syntax_checked_files: string[];
  module_count: number;
  solved_count: number;
  draft_count: number;
  has_experiment_entry: boolean;
  new_problems?: NewProblemSummary[];
  problem_import?: { added?: number; skipped?: number; ready?: number; quality_summary?: PackQualitySummary | null } | null;
  quality_summary?: PackQualitySummary | null;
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

function inferExternalSourceDir(localPython: string, externalSourceDir: string = ""): string {
  const explicit = (externalSourceDir || "").trim();
  if (explicit) return explicit;
  const hint = (localPython || "").trim();
  if (!hint) return "";
  const projFlag = hint.match(/--project\s+["']?([^"'\s;&|]+)["']?/i);
  if (projFlag) return projFlag[1].trim();
  const cdMatch = hint.match(/\bcd\s+["']?([^"'\s;&|]+)["']?/i);
  if (cdMatch) return cdMatch[1].trim();
  const posixVenv = hint.match(/(~?\/[^\s"';&|]+?)\/\.venv(?:\/|$)/);
  if (posixVenv) return posixVenv[1].replace(/\/+$/, "");
  const winVenv = hint.match(/([A-Za-z]:[\\/][^"';)>\r\n]+?)[\\/]\.venv(?:[\\/]|$)/i);
  if (winVenv) return winVenv[1].replace(/[\\/]+$/, "");
  return "";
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
  initialDocument,
  documents: providedDocuments,
  savedEnvs: providedSavedEnvs,
  onOpenEnvManager,
  tasks,
  categories,
  plans,
  onClose,
  onSaved,
}: {
  initialProject?: SavedProject | null;
  initialPlan?: StudyPlan | null;
  initialDocument?: DocumentProjectSource | null;
  documents?: StoredDocument[];
  savedEnvs?: SavedLocalEnv[];
  onOpenEnvManager?: () => void;
  tasks: Task[];
  categories: Category[];
  plans: StudyPlan[];
  onClose: () => void;
  onSaved: (project: SavedProject, addedProblems?: number) => void;
}) {
  const { t, locale } = useLanguage();
  const [fallbackEnvs] = useState<SavedLocalEnv[]>(() =>
    typeof window !== "undefined" ? loadSavedLocalEnvs(readLocalPref(LOCAL_PYTHON_KEY)) : [],
  );
  const savedEnvs = providedSavedEnvs && providedSavedEnvs.length > 0 ? providedSavedEnvs : fallbackEnvs;
  const [step, setStep] = useState<1 | 2>(1);
  const [creationMode, setCreationMode] = useState<CreationMode>(() => {
    if (initialDocument) return "from_content";
    if (initialProject || initialPlan) return "existing_tasks";
    return "from_content";
  });

  // Document & content mode state
  const [availableDocs, setAvailableDocs] = useState<StoredDocument[]>(providedDocuments ?? []);
  const [selectedDocId, setSelectedDocId] = useState(initialDocument?.documentId || "");
  const [sourceContent, setSourceContent] = useState(initialDocument?.selection || "");
  const [problemCount, setProblemCount] = useState<number | null>(null);
  const [customCountInput, setCustomCountInput] = useState("");

  const [projectName, setProjectName] = useState(
    initialProject?.title ||
      initialDocument?.documentTitle.replace(/\.[^.]+$/, "") ||
      (locale === "en" && initialPlan?.title_en) ||
      initialPlan?.title ||
      "",
  );
  const [goal, setGoal] = useState(
    initialProject?.description ||
      (locale === "en" && initialPlan?.description_en) ||
      initialPlan?.description ||
      "",
  );
  const [studyPlanId, setStudyPlanId] = useState<string>(initialProject?.study_plan_id || initialPlan?.id || "");
  const [codeSource, setCodeSource] = useState<"draft_or_solution" | "solution" | "draft_only">(
    initialProject?.code_source || "draft_or_solution",
  );
  const [envMode, setEnvMode] = useState<"reuse" | "venv">(initialProject?.env_mode || "reuse");
  const [localPython, setLocalPython] = useState(() => {
    if (initialProject?.local_python) return initialProject.local_python;
    if (typeof window === "undefined") return "";
    const envs = providedSavedEnvs && providedSavedEnvs.length > 0 ? providedSavedEnvs : loadSavedLocalEnvs(readLocalPref(LOCAL_PYTHON_KEY));
    return getDefaultLocalEnv(envs)?.command || readLocalPref(LOCAL_PYTHON_KEY);
  });
  const [dataMode, setDataMode] = useState<DataMode>(initialProject?.data_mode || "synthetic");
  const [dataClips, setDataClips] = useState<DataClipDraft[]>(() => initialProject?.data_clips || []);
  const [dataLocalPath, setDataLocalPath] = useState(initialProject?.data_dir || "");
  const [expandedClipName, setExpandedClipName] = useState("");
  const clipInputRef = useRef<HTMLInputElement>(null);

  // External reference repository directory tree & uploaded config/source files (e.g., pyproject.toml)
  const [externalSourceDir, setExternalSourceDir] = useState(
    () => initialProject?.external_source_dir || (typeof window !== "undefined" ? readLocalPref(EXTERNAL_SOURCE_DIR_KEY) : ""),
  );
  const [contextTree, setContextTree] = useState("");
  const [contextTreeRoot, setContextTreeRoot] = useState("");
  const [contextTreeCount, setContextTreeCount] = useState(0);
  const [showTreePreview, setShowTreePreview] = useState(false);
  const [contextFiles, setContextFiles] = useState<RepoContextFile[]>([]);
  const [folderCandidates, setFolderCandidates] = useState<FolderCandidateFile[]>([]);
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  const [folderPickerQuery, setFolderPickerQuery] = useState("");
  const folderInputRef = useRef<HTMLInputElement>(null);
  const singleContextInputRef = useRef<HTMLInputElement>(null);

  const [moduleContextMode, setModuleContextMode] = useState<"structure" | "full">(() =>
    initialProject ? "structure" : "full",
  );
  const [selectedIds, setSelectedIds] = useState<string[]>(() => {
    if (initialProject?.modules?.length) return [];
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

  // Load bookshelf documents lazily when opened from /projects so users can pick any doc directly
  useEffect(() => {
    if (providedDocuments && providedDocuments.length > 0) return;
    const controller = new AbortController();
    void api<DocumentLibrary>("/documents", { signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted && res?.documents) {
          setAvailableDocs(res.documents);
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [providedDocuments]);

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

  const canGeneratePrompt =
    creationMode === "from_content"
      ? Boolean(selectedDocId || sourceContent.trim() || contextTree.trim() || contextFiles.length > 0)
      : selectedIds.length > 0 || Boolean(initialProject && moduleContextMode === "structure");

  function applyStudyPlan(planId: string) {
    setStudyPlanId(planId);
    if (!planId) return;
    const found = plans.find((p) => p.id === planId);
    if (!found) return;
    setSelectedIds(found.items.map((item) => item.task_id).slice(0, 40));
    if (!projectName.trim()) setProjectName((locale === "en" && found.title_en) || found.title);
    if (!goal.trim()) setGoal((locale === "en" && found.description_en) || found.description);
  }

  function handleDocSelect(docId: string) {
    setSelectedDocId(docId);
    if (!docId) return;
    const doc = availableDocs.find((item) => item.id === docId);
    if (doc && !projectName.trim()) {
      setProjectName(documentTitle(doc, locale).replace(/\.[^.]+$/, ""));
    }
  }

  function toggleTask(taskId: string) {
    setSelectedIds((prev) =>
      prev.includes(taskId) ? prev.filter((id) => id !== taskId) : prev.length >= 100 ? prev : [...prev, taskId],
    );
  }

  async function handleSelectContextFolder(event: ChangeEvent<HTMLInputElement>) {
    const files = event.target.files;
    if (!files || !files.length) return;
    setError("");
    try {
      const extracted = await extractFolderContext(files);
      setContextTree(extracted.treeText);
      setContextTreeRoot(extracted.rootName);
      setContextTreeCount(extracted.totalEntries);
      setFolderCandidates(extracted.candidates);
      if (extracted.autoFiles.length > 0) {
        setContextFiles((prev) => {
          const byPath = new Map(prev.map((item) => [item.path, item]));
          for (const f of extracted.autoFiles) byPath.set(f.path, f);
          return Array.from(byPath.values()).slice(0, 16);
        });
      }
      if (!projectName.trim() && extracted.rootName && extracted.rootName !== "folder") {
        setProjectName(extracted.rootName);
      }
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      event.target.value = "";
    }
  }

  async function handleSelectContextFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length) return;
    setError("");
    try {
      const parsed = (await Promise.all(files.slice(0, 12).map((f) => readContextFile(f)))).filter(
        (item): item is RepoContextFile => Boolean(item),
      );
      if (!parsed.length) {
        setError(t("所选文件为二进制格式，请上传文本或配置文件（如 pyproject.toml、.py、.md、.json）。"));
        return;
      }
      setContextFiles((prev) => {
        const byPath = new Map(prev.map((item) => [item.path, item]));
        for (const f of parsed) byPath.set(f.path, f);
        return Array.from(byPath.values()).slice(0, 16);
      });
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  async function toggleFolderCandidate(cand: FolderCandidateFile) {
    const exists = contextFiles.some((f) => f.path === cand.path);
    if (exists) {
      setContextFiles((prev) => prev.filter((f) => f.path !== cand.path));
      return;
    }
    if (contextFiles.length >= 16) return;
    const parsed = await readContextFile(cand.file, cand.path);
    if (parsed) {
      setContextFiles((prev) => [...prev.filter((f) => f.path !== parsed.path), parsed].slice(0, 16));
    }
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
    if (!canGeneratePrompt || isBundling) return;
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
      const pyClean = localPython.trim();
      const extDirClean = externalSourceDir.trim();
      if (pyClean) {
        try { window.localStorage.setItem(LOCAL_PYTHON_KEY, pyClean); } catch { /* optional */ }
      }
      if (extDirClean) {
        try { window.localStorage.setItem(EXTERNAL_SOURCE_DIR_KEY, extDirClean); } catch { /* optional */ }
      }
      const payload =
        creationMode === "from_content"
          ? {
              mode: "from_content",
              project_id: initialProject?.id ?? null,
              project_name: projectName.trim(),
              document_id: selectedDocId || null,
              source_content: sourceContent.trim(),
              problem_count: problemCount,
              goal: goal.trim(),
              code_source: codeSource,
              env_mode: envMode,
              data_mode: dataMode,
              data_dir: dataMode === "real" ? dirClean : "",
              data_clips: clipsPayload,
              local_python: pyClean,
              external_source_dir: extDirClean,
              context_tree: contextTree,
              context_files: contextFiles,
            }
          : {
              mode: "existing_tasks",
              project_id: initialProject?.id ?? null,
              project_name: projectName.trim(),
              study_plan_id: studyPlanId || null,
              task_ids: selectedIds,
              goal: goal.trim(),
              code_source: codeSource,
              module_context_mode: moduleContextMode,
              env_mode: envMode,
              data_mode: dataMode,
              data_dir: dataMode === "real" ? dirClean : "",
              data_clips: clipsPayload,
              local_python: pyClean,
              external_source_dir: extDirClean,
              context_tree: contextTree,
              context_files: contextFiles,
            };

      const result = await api<{ filename: string; module_count: number; draft_count: number; bundle_markdown: string }>(
        "/projects/prompt-bundle",
        {
          method: "POST",
          body: JSON.stringify(payload),
        },
      );
      if (initialProject?.id) {
        void api(`/projects/${encodeURIComponent(initialProject.id)}`, {
          method: "PATCH",
          body: JSON.stringify({
            data_mode: dataMode,
            data_dir: dataMode === "real" ? dirClean : "",
            data_clips: clipsPayload,
            local_python: pyClean,
            external_source_dir: extDirClean,
          }),
        }).catch(() => undefined);
      }
      if (action === "copy") {
        await navigator.clipboard.writeText(result.bundle_markdown);
        setCopiedBundle(true);
        setBundleNotice(
          creationMode === "from_content"
            ? result.module_count > 0
              ? t("已复制「项目 + {0} 道配套题目」提示词！发给 Web AI 后，将返回的 JSON 贴回下方即可一次性入库。", result.module_count)
              : t("已复制「项目 + 自适应配套题目」提示词！发给 Web AI 后，将返回的 JSON 贴回下方即可一次性入库。")
            : t("已复制 {0} 个模块组装包（含 {1} 份个人草稿），去 Web AI 发送后直接贴回下方。", result.module_count, result.draft_count),
        );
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
      const result = await api<{
        project: SavedProject;
        problem_import?: { added?: number; skipped?: number } | null;
      }>("/projects/plan?apply=true", {
        method: "POST",
        body: JSON.stringify({
          raw_text: rawJson,
          project_id: initialProject?.id ?? null,
          study_plan_id: studyPlanId || null,
          data_mode: dataMode,
          data_dir: dataMode === "real" ? dirClean : "",
          data_clips: clipsPayload,
          local_python: localPython.trim(),
          external_source_dir: inferExternalSourceDir(localPython, externalSourceDir),
        }),
      });
      onSaved(result.project, result.problem_import?.added ?? 0);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setIsSaving(false);
    }
  }

  const dataModeLabel =
    dataMode === "real"
      ? t("真实数据 ({0})", dataClips.length)
      : dataMode === "none"
        ? t("无外部数据")
        : t("模拟数据");

  return (
    <Modal
      title={t(initialProject ? "用 Web AI 迭代项目" : "新建实战项目")}
      onClose={onClose}
      wide
      isBusy={isBundling || isChecking || isSaving}
    >
      <div className="form-stack project-modal-stack">
        <div className="project-step-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={step === 1}
            className={`project-step-tab ${step === 1 ? "is-active" : ""}`}
            onClick={() => setStep(1)}
          >
            <span>1</span>
            {t("配置并复制提示词")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={step === 2}
            className={`project-step-tab ${step === 2 ? "is-active" : ""}`}
            onClick={() => setStep(2)}
          >
            <span>2</span>
            {t("粘贴 JSON 一键入库")}
          </button>
        </div>

        {step === 1 && (
          <>
            <div className="project-mode-cards" role="radiogroup" aria-label={t(initialProject ? "项目迭代方式" : "项目创建方式")}>
              <button
                type="button"
                className={`project-mode-card ${creationMode === "from_content" ? "is-active" : ""}`}
                aria-pressed={creationMode === "from_content"}
                onClick={() => setCreationMode("from_content")}
              >
                <span className="project-mode-icon"><FileText size={16} /></span>
                <span className="project-mode-copy">
                  <strong>
                    {t(
                      initialProject
                        ? "增量追加新题（选文档 / 贴新要求）"
                        : "从文档 / 内容生成（项目 + 题目）",
                    )}
                  </strong>
                  <small>
                    {t(
                      initialProject
                        ? "保留原项目模块与脚本，基于新文档或作业要求追加新练习题并更新实验"
                        : "选书架文档或贴入资料，一次同时产出练习题与可运行项目",
                    )}
                  </small>
                </span>
              </button>
              <button
                type="button"
                className={`project-mode-card ${creationMode === "existing_tasks" ? "is-active" : ""}`}
                aria-pressed={creationMode === "existing_tasks"}
                onClick={() => setCreationMode("existing_tasks")}
              >
                <span className="project-mode-icon"><Layers size={16} /></span>
                <span className="project-mode-copy">
                  <strong>
                    {t(
                      initialProject
                        ? "基于现有模块迭代（改脚本 / 也可加新题）"
                        : "从现有题库组装",
                    )}
                  </strong>
                  <small>
                    {t(
                      initialProject
                        ? "带上已有模块与最新 experiment.py，可优化脚本或在目标中要求追加新题"
                        : "挑选题集或已写草稿的题目，拼装成端到端实验",
                    )}
                  </small>
                </span>
              </button>
            </div>

            <div className="project-export-grid">
              <label className="form-label">
                {t("项目名称")}
                <input
                  className="field"
                  value={projectName}
                  placeholder={t("例如：CS336 Scaling Laws Lab")}
                  onChange={(event) => setProjectName(event.target.value)}
                  maxLength={120}
                />
              </label>
              <label className="form-label">
                {t(initialProject ? "本次迭代需求（改脚本 / 新增题目）" : "实验目标（可选）")}
                <input
                  className="field"
                  value={goal}
                  placeholder={t(
                    initialProject
                      ? "例如：新增 Problem (nsys_profile) 题目模块并串联进 experiment.py"
                      : "一句话说明最终想跑通的实验或效果",
                  )}
                  onChange={(event) => setGoal(event.target.value)}
                  maxLength={1000}
                />
              </label>
            </div>

            {creationMode === "from_content" ? (
              <div className="project-content-panel">
                <div className="project-export-grid">
                  <label className="form-label">
                    {t("关联书架文档（可选）")}
                    <select className="field" value={selectedDocId} onChange={(event) => handleDocSelect(event.target.value)}>
                      <option value="">{t("不选文档，直接粘贴内容…")}</option>
                      {availableDocs.map((doc) => (
                        <option key={doc.id} value={doc.id}>
                          {documentTitle(doc, locale)} ({doc.format.toUpperCase()})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="form-label">
                    {t("同步生成配套题数")}
                    <div className="project-count-pills" role="radiogroup" aria-label={t("同步生成配套题数")}>
                      <button
                        type="button"
                        className={`project-pill ${problemCount === null ? "is-active" : ""}`}
                        onClick={() => {
                          setProblemCount(null);
                          setCustomCountInput("");
                        }}
                      >
                        {t("AI 自定")}
                      </button>
                      {[1, 2, 4, 8].map((count) => (
                        <button
                          key={count}
                          type="button"
                          className={`project-pill ${problemCount === count ? "is-active" : ""}`}
                          onClick={() => {
                            setProblemCount(count);
                            setCustomCountInput(String(count));
                          }}
                        >
                          {t("{0} 题", count)}
                        </button>
                      ))}
                      <input
                        type="number"
                        className="field project-count-input"
                        min={1}
                        max={100}
                        placeholder={t("1–100")}
                        aria-label={t("自定义题数 (1–100)")}
                        value={customCountInput}
                        onChange={(event) => {
                          const raw = event.target.value;
                          setCustomCountInput(raw);
                          if (!raw.trim()) {
                            setProblemCount(null);
                            return;
                          }
                          const parsed = Math.max(1, Math.min(100, Math.round(Number(raw))));
                          if (Number.isFinite(parsed)) setProblemCount(parsed);
                        }}
                      />
                    </div>
                  </label>
                </div>

                <label className="form-label">
                  {selectedDocId ? t("补充重点 / 选中片段（可选，将与文档全文合并发给 Web AI）") : t("粘贴论文片段、作业要求或项目想法")}
                  <textarea
                    className="field"
                    rows={5}
                    value={sourceContent}
                    placeholder={
                      selectedDocId
                        ? t("例如：重点聚焦第 2 章 IsoFLOPs 拟合与幂律外推，生成对应练习题与训练脚本…")
                        : t("粘贴任意论文段落、课程作业或思路，Web AI 会自动拆成配套练习题 + 完整可运行项目…")
                    }
                    onChange={(event) => setSourceContent(event.target.value)}
                  />
                </label>
                {initialProject && (
                  <p className="project-structure-hint">
                    <Check size={13} aria-hidden="true" />
                    <span>
                      {t(
                        "已自动附带 `{0}/` 项目目录树 + {1} 个已有模块的公开接口签名与当前脚本（不贴各题完整实现，省 Token）",
                        initialProject.slug,
                        initialProject.modules.length,
                      )}
                    </span>
                  </p>
                )}
              </div>
            ) : (
              <div className="project-picker-stack">
                <div className="project-env-row">
                  <span className="project-env-label">{t("发送给 Web AI 的模块粒度")}</span>
                  <button
                    type="button"
                    className={`project-pill ${moduleContextMode === "structure" ? "is-active" : ""}`}
                    onClick={() => setModuleContextMode("structure")}
                  >
                    {t("仅发项目结构 + 公开签名（推荐 · 省 Token）")}
                  </button>
                  <button
                    type="button"
                    className={`project-pill ${moduleContextMode === "full" ? "is-active" : ""}`}
                    onClick={() => {
                      setModuleContextMode("full");
                      if (initialProject?.modules?.length && selectedIds.length === 0) {
                        setSelectedIds(initialProject.modules.map((m) => m.task_id).slice(0, 40));
                      }
                    }}
                  >
                    {t("附带所选题目完整源码")}
                  </button>
                </div>

                {initialProject && moduleContextMode === "structure" ? (
                  <div className="project-structure-card">
                    <div className="project-structure-head">
                      <strong>
                        <FolderTree size={14} aria-hidden="true" />
                        {t("将发送轻量项目结构：`{0}/`（含 {1} 个已有模块签名 + 最新脚本）", initialProject.slug, initialProject.modules.length)}
                      </strong>
                      <small>{t("不需要发送全部题目完整代码，Web AI 仍能 100% 掌握项目目录、模块名与所有可导入函数签名。")}</small>
                    </div>
                    <div className="project-ext-file-strip">
                      {initialProject.modules.map((m) => (
                        <span key={m.task_id} className="project-ext-file-pill" title={m.title || m.role}>
                          <code>{`modules/${m.module}.py`}</code>
                        </span>
                      ))}
                      {initialProject.files.map((f) => (
                        <span key={f.path} className="project-ext-file-pill">
                          <code>{f.path}</code>
                        </span>
                      ))}
                    </div>
                    <details className="project-structure-extra">
                      <summary>
                        {t("可选：额外附带特定题目的完整实现源码（当前已选 {0} 题，0 题也可直接生成）", selectedIds.length)}
                      </summary>
                      <div className="project-picker-stack" style={{ marginTop: 8 }}>
                        <div className="project-picker-header">
                          <label className="search-field project-picker-search">
                            <Search size={14} aria-hidden="true" />
                            <input
                              type="search"
                              value={query}
                              placeholder={t("筛选题目（已选置顶）…")}
                              onChange={(event) => setQuery(event.target.value)}
                            />
                          </label>
                          <div className="project-picker-actions">
                            <span className="muted">{t("已选 {0}/100", selectedIds.length)}</span>
                            <button type="button" className="text-button" onClick={() => setSelectedIds([])}>
                              {t("清空")}
                            </button>
                          </div>
                        </div>
                        <div className="project-task-list project-task-list-tall">
                          {visibleTasks.slice(0, 100).map((task) => {
                            const checked = selectedSet.has(task.id);
                            const hasDraft = Boolean(task.progress.draft_updated_at);
                            return (
                              <label key={task.id} className={`project-task-row ${checked ? "is-checked" : ""}`}>
                                <input type="checkbox" checked={checked} onChange={() => toggleTask(task.id)} />
                                <span className="project-task-title">
                                  #{task.problem_number} {problemTitle(task, locale)}
                                </span>
                                <span className="project-task-badges">
                                  {task.progress.status === "solved" && (
                                    <span className="study-code-pill is-solved">
                                      <Check size={11} />
                                      {t("已通过")}
                                    </span>
                                  )}
                                  {hasDraft && <span className="study-code-pill is-draft">{t("草稿")}</span>}
                                  <DifficultyBadge difficulty={task.difficulty} />
                                </span>
                              </label>
                            );
                          })}
                          {!visibleTasks.length && <p className="muted project-task-empty">{t("没有匹配的题目")}</p>}
                        </div>
                      </div>
                    </details>
                  </div>
                ) : (
                  <>
                    <label className="form-label">
                      {t("从题集快速带入")}
                      <select className="field" value={studyPlanId} onChange={(event) => applyStudyPlan(event.target.value)}>
                        <option value="">{t("自由挑选题目…")}</option>
                        {plans.map((p) => (
                          <option key={p.id} value={p.id}>
                            {(locale === "en" && p.title_en) || p.title} ({p.items.length})
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="project-picker-header">
                      <label className="search-field project-picker-search">
                        <Search size={14} aria-hidden="true" />
                        <input
                          type="search"
                          value={query}
                          placeholder={t("筛选题目（已选置顶）…")}
                          onChange={(event) => setQuery(event.target.value)}
                        />
                      </label>
                      <div className="project-picker-actions">
                        <span className="muted">{t("已选 {0}/100", selectedIds.length)}</span>
                        <button type="button" className="text-button" onClick={() => setSelectedIds([])}>
                          {t("清空")}
                        </button>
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
                            <span className="project-task-title">
                              #{task.problem_number} {problemTitle(task, locale)}
                            </span>
                            <span className="project-task-badges">
                              {task.progress.status === "solved" && (
                                <span className="study-code-pill is-solved">
                                  <Check size={11} />
                                  {t("已通过")}
                                </span>
                              )}
                              {hasDraft && <span className="study-code-pill is-draft">{t("草稿")}</span>}
                              <DifficultyBadge difficulty={task.difficulty} />
                            </span>
                          </label>
                        );
                      })}
                      {!visibleTasks.length && <p className="muted project-task-empty">{t("没有匹配的题目")}</p>}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Visually separated Card ②: Read-Only External Reference Repo (copies files only, NEVER writes .venv) */}
            <div className="project-sep-card is-source">
              <div className="project-sep-head">
                <span className="project-sep-title">
                  <FolderTree size={14} aria-hidden="true" />
                  {t("外部参考仓库（只读拷贝源，可选）")}
                </span>
                <span className="project-sep-badge is-source">{t("只拷贝所需文件 · 绝不在此建 .venv")}</span>
              </div>
              <div className="project-context-head">
                <div className="project-context-title">
                  <small>{t("只需传目录树或 pyproject.toml，Web AI 会把需保留的外部文件写进自动拷贝命令，无需上传源码")}</small>
                </div>
                <div className="project-context-actions">
                  <input
                    ref={folderInputRef}
                    type="file"
                    multiple
                    {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
                    className="visually-hidden"
                    onChange={(event) => void handleSelectContextFolder(event)}
                  />
                  <input
                    ref={singleContextInputRef}
                    type="file"
                    multiple
                    className="visually-hidden"
                    onChange={(event) => void handleSelectContextFiles(event)}
                  />
                  <button
                    type="button"
                    className="button button-small"
                    onClick={() => folderInputRef.current?.click()}
                  >
                    <FolderTree size={13} />
                    {contextTree ? t("重选目录树") : t("上传文件夹目录树")}
                  </button>
                  <button
                    type="button"
                    className="button button-small"
                    onClick={() => singleContextInputRef.current?.click()}
                  >
                    <FileUp size={13} />
                    {t("添加参考文件")}
                  </button>
                </div>
              </div>

              <label className="form-label project-ext-dir-row">
                <span>{t("外部仓库本机路径（填 Windows F:\\... 或 WSL2 ~/... 均可，WSL2 运行时自动映射 /mnt/...）")}</span>
                <input
                  className="field project-mono-input"
                  value={externalSourceDir}
                  placeholder={t("如：F:\\Desktop\\job\\agent\\assignment2-systems-main 或 ~/assignment2-systems-main")}
                  onChange={(event) => setExternalSourceDir(event.target.value)}
                  maxLength={400}
                />
                {externalSourceDir.trim() && toWslPosixPath(externalSourceDir) !== externalSourceDir.trim() && (
                  <span className="project-parsed-hint">
                    <Check size={12} aria-hidden="true" />
                    {t("WSL2 自动映射只读路径：{0}", toWslPosixPath(externalSourceDir))}
                  </span>
                )}
              </label>

              {(contextTree || contextFiles.length > 0) && (
                <div className="project-context-body">
                  {contextTree && (
                    <div className="project-context-tree-bar">
                      <button
                        type="button"
                        className="project-data-clip-toggle"
                        aria-expanded={showTreePreview}
                        onClick={() => setShowTreePreview((open) => !open)}
                      >
                        <Eye size={13} aria-hidden="true" />
                        <span>
                          <strong>{contextTreeRoot}/</strong> · {t("已提取目录树（{0} 项，已自动忽略 .venv/.git）", contextTreeCount)}
                        </span>
                        {showTreePreview ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                      </button>
                      <div className="project-context-tree-btns">
                        {folderCandidates.length > 0 && (
                          <button
                            type="button"
                            className="text-button"
                            onClick={() => setShowFolderPicker((open) => !open)}
                          >
                            {t(showFolderPicker ? "收起文件勾选" : "勾选文件夹内代码 ({0})", folderCandidates.length)}
                          </button>
                        )}
                        <button
                          type="button"
                          className="icon-button"
                          aria-label={t("移除目录树")}
                          onClick={() => {
                            setContextTree("");
                            setContextTreeRoot("");
                            setContextTreeCount(0);
                            setFolderCandidates([]);
                            setShowTreePreview(false);
                            setShowFolderPicker(false);
                          }}
                        >
                          <X size={13} />
                        </button>
                      </div>
                    </div>
                  )}

                  {showTreePreview && contextTree && (
                    <pre className="project-context-tree-pre">
                      <code>{contextTree}</code>
                    </pre>
                  )}

                  {showFolderPicker && folderCandidates.length > 0 && (
                    <div className="project-context-picker">
                      <input
                        type="search"
                        className="field"
                        value={folderPickerQuery}
                        placeholder={t("筛选文件夹内的 .toml / .py / .md 文件…")}
                        onChange={(event) => setFolderPickerQuery(event.target.value)}
                      />
                      <div className="project-context-picker-list">
                        {folderCandidates
                          .filter(
                            (c) =>
                              !folderPickerQuery.trim() ||
                              c.path.toLowerCase().includes(folderPickerQuery.trim().toLowerCase()),
                          )
                          .slice(0, 60)
                          .map((cand) => {
                            const checked = contextFiles.some((f) => f.path === cand.path);
                            return (
                              <label key={cand.path} className={`project-context-picker-row ${checked ? "is-checked" : ""}`}>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => void toggleFolderCandidate(cand)}
                                />
                                <code>{cand.path}</code>
                                <span className="muted">{formatFileSize(cand.size)}</span>
                              </label>
                            );
                          })}
                      </div>
                    </div>
                  )}

                  {contextFiles.length > 0 && (
                    <div className="project-context-chips">
                      {contextFiles.map((cf) => (
                        <span key={cf.path} className="project-context-chip">
                          <FileCode2 size={12} aria-hidden="true" />
                          <code title={cf.path}>{cf.path}</code>
                          <small>{formatFileSize(cf.total_bytes)}</small>
                          <button
                            type="button"
                            className="icon-button"
                            aria-label={t("移除文件")}
                            onClick={() => setContextFiles((prev) => prev.filter((item) => item.path !== cf.path))}
                          >
                            <X size={12} />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Progressive disclosure for Data Mode, Local Python & Advanced Options */}
            <details className="project-advanced-details" open={dataMode === "real"}>
              <summary className="project-advanced-summary">
                <span><Settings2 size={14} aria-hidden="true" />{t("数据与本地环境选项")}</span>
                <span className="project-advanced-badges">
                  <span>{dataModeLabel}</span>
                  <span>·</span>
                  <span>{t(envMode === "reuse" ? "复用当前环境" : "独立 .venv")}</span>
                </span>
              </summary>
              <div className="project-advanced-body">
                <div className="project-data-box">
                  <div className="project-env-row">
                    <span className="project-env-label">
                      <Database size={13} aria-hidden="true" />
                      {t("数据模式")}
                    </span>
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
                          <Upload size={13} />
                          {dataClips.length ? t("添加文件 ({0}/8)", dataClips.length) : t("选数据文件（可多选）")}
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
                                  <pre className="project-data-clip-preview">
                                    <code>{clip.preview_text || t("(空切片)")}</code>
                                  </pre>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="muted project-data-hint">{t("每个文件仅本地截取前 4 KB（0 上传）；点击文件名可预览切片。")}</p>
                      )}
                    </div>
                  )}
                </div>

                <div className="project-sep-card is-runtime">
                  <div className="project-sep-head">
                    <span className="project-sep-title">
                      <Cpu size={14} aria-hidden="true" />
                      {t("本机运行环境（决定用哪个 Python / GPU 跑）")}
                    </span>
                    {onOpenEnvManager && (
                      <button type="button" className="text-button" onClick={onOpenEnvManager}>
                        {t("管理环境列表 →")}
                      </button>
                    )}
                  </div>
                  <div className="project-env-picker-row" role="group" aria-label={t("选择已保存的本机环境")}>
                    {savedEnvs.map((env) => {
                      const active = localPython.trim() === env.command.trim();
                      return (
                        <button
                          key={env.id}
                          type="button"
                          className={`project-env-pill-choice ${active ? "is-active" : ""}`}
                          title={env.note || env.command}
                          onClick={() => setLocalPython(env.command)}
                        >
                          {active && <Check size={12} aria-hidden="true" />}
                          <span>{env.name}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="project-export-grid">
                    <label className="form-label">
                      {t("运行命令或 Python 路径（可选，与外部仓库完全分离）")}
                      <input
                        className="field project-mono-input"
                        value={localPython}
                        placeholder={t("如：cd ~/assignment2-systems-main && uv run、auto:wsl-uv 或 python.exe")}
                        onChange={(event) => setLocalPython(event.target.value)}
                        maxLength={400}
                      />
                      {localPython.trim() === "auto:wsl-uv" && (
                        <span className="project-parsed-hint">
                          <Check size={12} aria-hidden="true" />
                          {t("导出 run.sh 将自动在 WSL2 原生盘 ~/.local/share/torchcode-venvs/<slug> 建隔离环境（绝不写 F 盘 .venv）")}
                        </span>
                      )}
                      {localPython.trim() && localPython.trim() !== "auto:wsl-uv" && extractPythonExecutable(localPython) && extractPythonExecutable(localPython) !== localPython.trim() && (
                        <span className="project-parsed-hint">
                          <Check size={12} aria-hidden="true" />
                          {t("已自动解析 Python：{0}", extractPythonExecutable(localPython))}
                        </span>
                      )}
                    </label>
                    <label className="form-label">
                      {t("代码来源")}
                      <select
                        className="field"
                        value={codeSource}
                        onChange={(event) => setCodeSource(event.target.value as "draft_or_solution" | "solution" | "draft_only")}
                      >
                        <option value="draft_or_solution">{t("优先我的草稿（未写用参考解）")}</option>
                        <option value="solution">{t("全部使用参考解")}</option>
                        <option value="draft_only">{t("仅导出我的草稿")}</option>
                      </select>
                    </label>
                  </div>
                </div>

                <div className="project-env-row">
                  <span className="project-env-label">{t("环境策略")}</span>
                  <button type="button" className={`project-pill ${envMode === "reuse" ? "is-active" : ""}`} onClick={() => setEnvMode("reuse")}>
                    {t("复用当前环境（推荐）")}
                  </button>
                  <button type="button" className={`project-pill ${envMode === "venv" ? "is-active" : ""}`} onClick={() => setEnvMode("venv")}>
                    {t("独立 .venv")}
                  </button>
                </div>
              </div>
            </details>

            {bundleNotice && (
              <p className="project-notice" role="status">
                {bundleNotice}
              </p>
            )}
            <ErrorNotice message={error} />
            <div className="modal-actions">
              <button type="button" className="button" onClick={() => void requestPromptBundle("download")} disabled={!canGeneratePrompt || isBundling}>
                <Download size={15} />
                {t("下载 .md")}
              </button>
              <button
                type="button"
                className="button button-primary"
                onClick={() => void requestPromptBundle("copy")}
                disabled={!canGeneratePrompt || isBundling}
              >
                {copiedBundle ? <ClipboardCheck size={15} /> : <Copy size={15} />}
                {copiedBundle ? t("已复制给 Web AI") : t("复制提示词并去第 2 步 →")}
              </button>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            {bundleNotice && (
              <p className="project-notice" role="status">
                {bundleNotice}
              </p>
            )}
            <p className="muted project-export-intro">
              {t("粘贴 Web AI 返回的完整回复（支持 ```json 代码块）。如果 JSON 中带有 problems，系统会一次性同时导入新题目并创建项目。")}
            </p>
            <textarea
              className="field project-json-input"
              rows={10}
              value={rawJson}
              placeholder={'{\n  "schema_version": "torchcode-project-plan/v1",\n  "title": "CS336 Scaling Laws Lab",\n  "problems": [...],\n  "modules": [...],\n  "files": [{"path": "experiment.py", "content": "..."}]\n}'}
              onChange={(event) => {
                setRawJson(event.target.value);
                setPreview(null);
              }}
            />
            {preview && (
              <div className="project-preview-box">
                <div className="project-preview-head">
                  <strong>
                    <Check size={15} />
                    {preview.title}
                  </strong>
                  <span className="muted">
                    {t("{0} 个模块 · {1} 个脚本文件 · AST 语法全通过", preview.module_count, preview.files.length)}
                  </span>
                </div>
                {preview.new_problems && preview.new_problems.length > 0 && (
                  <div className="project-preview-problems">
                    <span className="project-preview-sub">
                      <Sparkles size={13} />
                      {t(
                        "将同时导入 {0} 道配套练习题（跳过 {1} 道重复）",
                        preview.problem_import?.ready ?? preview.new_problems.length,
                        preview.problem_import?.skipped ?? 0,
                      )}
                    </span>
                    <QualitySummaryBanner summary={preview.quality_summary ?? preview.problem_import?.quality_summary} />
                    <ul className="project-preview-problem-list">
                      {preview.new_problems.map((prob) => (
                        <li key={prob.key}>
                          <div className="project-preview-problem-row">
                            <span>{(locale === "en" && prob.title_en) || prob.title}</span>
                            <span className="project-preview-problem-badges">
                              <ProblemQualityBadge quality={prob.quality} />
                              {prob.difficulty && <DifficultyBadge difficulty={prob.difficulty as "Easy" | "Medium" | "Hard"} />}
                            </span>
                          </div>
                          <ProblemQualityMissingLine quality={prob.quality} />
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {preview.external_files && preview.external_files.length > 0 && (
                  <div className="project-preview-external">
                    <span className="project-preview-sub">
                      <FolderTree size={13} />
                      {t("将在本地运行前自动从外部仓库拷贝 {0} 项文件（零网页上传）", preview.external_files.length)}
                    </span>
                    <div className="project-context-chips">
                      {preview.external_files.map((ef) => (
                        <span key={ef.dst} className="project-context-chip" title={ef.reason || ef.src}>
                          <code>{ef.src === ef.dst ? ef.dst : `${ef.src} → ${ef.dst}`}</code>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                <div className="project-preview-tree">
                  {preview.file_tree.map((entry) => (
                    <code key={entry}>{entry}</code>
                  ))}
                </div>
              </div>
            )}
            <ErrorNotice message={error} />
            <div className="modal-actions">
              <button type="button" className="button" onClick={() => setStep(1)}>
                {t("← 返回第 1 步")}
              </button>
              <button type="button" className="button" onClick={() => void runPreview()} disabled={!rawJson.trim() || isChecking}>
                <Sparkles size={15} />
                {isChecking ? t("校验中…") : t("预览校验")}
              </button>
              <button type="button" className="button button-primary" onClick={() => void savePlan()} disabled={!rawJson.trim() || isSaving}>
                <FolderKanban size={15} />
                {isSaving
                  ? t("保存中…")
                  : preview?.new_problems?.length
                    ? t("导入题目并保存项目")
                    : t("保存到项目库")}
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
  const { account, tasks, categories, study_plans: plans = [], refresh: refreshLibrary } = useLibrary();
  const [projects, setProjects] = useState<SavedProject[]>([]);
  const [projectCategories, setProjectCategories] = useState<ProjectCategory[]>([]);
  const [categoryFilter, setCategoryFilter] = useState("");
  const [isCreatingCategory, setIsCreatingCategory] = useState(false);
  const [newCatZh, setNewCatZh] = useState("");
  const [newCatEn, setNewCatEn] = useState("");
  const [newCatParentId, setNewCatParentId] = useState("");
  const [isSavingCategory, setIsSavingCategory] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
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
  const [savedLocalEnvs, setSavedLocalEnvs] = useState<SavedLocalEnv[]>(() =>
    typeof window !== "undefined" ? loadSavedLocalEnvs(readLocalPref(LOCAL_PYTHON_KEY)) : [],
  );
  const [isManagingEnvs, setIsManagingEnvs] = useState(false);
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
    if (!categoryFilter) return projects;
    if (categoryFilter === "uncategorized") return projects.filter((p) => !p.category_id);
    const childIds = new Set((projectCatTree.childrenByParent.get(categoryFilter) ?? []).map((c) => c.id));
    return projects.filter((p) => p.category_id === categoryFilter || (p.category_id && childIds.has(p.category_id)));
  }, [projects, categoryFilter, projectCatTree]);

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

  const loadProjects = useCallback(async () => {
    setIsLoading(true);
    setError("");
    try {
      const data = await api<{ projects: SavedProject[]; categories?: ProjectCategory[] }>("/projects", { cache: "no-store" });
      setProjects(data.projects || []);
      setProjectCategories(data.categories || []);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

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
      <header className="projects-header">
        <div className="projects-title-block">
          <h1>{t("项目库")}</h1>
          <p>{t("把文档、论文或练习题变成可本地运行的实战项目，边做题边同步草稿。")}</p>
        </div>
        {canEdit && (
          <div className="projects-header-actions">
            <button type="button" className="button" onClick={() => setIsManagingEnvs(true)}>
              <Cpu size={15} />
              {t("本机环境 ({0})", savedLocalEnvs.length)}
            </button>
            <button type="button" className="button" onClick={() => setIsCreatingCategory(true)}>
              <Plus size={15} />
              {t("新建分类")}
            </button>
            <button type="button" className="button button-primary" onClick={() => setAssemblerTarget(null)}>
              <Plus size={16} />
              {t("新建项目")}
            </button>
          </div>
        )}
      </header>

      {/* Clear 3-step visual workflow guide for new users */}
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
          <span className="project-row-icon project-empty-icon">
            <FolderKanban size={24} />
          </span>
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
          {(projectCategories.length > 0 || projectCatCounts.uncategorized > 0) && (
            <div className="projects-category-bar">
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
                    <span className="project-row-icon">
                      <FolderKanban size={18} />
                    </span>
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
                      className="button button-primary"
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
                  {activeTab === "modules" && (
                    <ul className="project-module-list">
                      {project.modules.map((m, idx) => {
                        const label = (locale === "en" && m.title_en) || m.title || m.role || m.module;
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
                              <span className="project-module-name">{label}</span>
                              <span className={`project-module-status ${statusClass}`}>{statusLabel}</span>
                              <span className="project-module-go" aria-hidden="true">
                                {t("去做题")}
                                <ArrowRight size={13} />
                              </span>
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  )}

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
