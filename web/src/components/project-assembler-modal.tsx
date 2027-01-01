"use client";

import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import {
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
  FolderOpen,
  FolderTree,
  Layers,
  Search,
  Settings2,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { api, errorMessage, problemTitle, type Category, type StudyPlan, type Task } from "@/lib/api";
import { matchingCategoryIds } from "@/lib/categories";
import { documentTitle, type DocumentLibrary, type DocumentProjectSource, type StoredDocument } from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";
import { localizedText } from "@/lib/localized-content";
import { AUTO_WSL_UV_CMD, getDefaultLocalEnv, loadSavedLocalEnvs, normalizeSavedLocalEnvs, toWslPosixPath, type SavedLocalEnv } from "@/lib/local-envs";
import {
  EXTERNAL_SOURCE_DIR_KEY,
  LOCAL_PYTHON_KEY,
  formatFileSize,
  inferExternalSourceDir,
  loadExternalDirHistory,
  readBrowserClip,
  readLocalPref,
  rememberExternalDir,
  type CodeSourceMode,
  type CreationMode,
  type DataClipDraft,
  type DataMode,
  type ProjectPreview,
  type SavedProject,
} from "@/lib/project-helpers";
import {
  extractFolderContext,
  readContextFile,
  type FolderCandidateFile,
  type RepoContextFile,
} from "@/lib/repo-context";
import { CompactCategoryFilter } from "./compact-category-filter";
import {
  ProblemQualityBadge,
  ProblemQualityMissingLine,
  QualitySummaryBanner,
} from "./problem-quality-bar";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./primitives";
import { DifficultyBadge, ErrorNotice, Modal } from "./ui";

const MAX_SELECTABLE_TASKS = 100;

function ProjectTaskPicker({
  tasks,
  selectedSet,
  selectedCount,
  query,
  onQueryChange,
  onToggle,
  onClear,
  categories,
  categoryFilter,
  onCategoryChange,
}: {
  tasks: Task[];
  selectedSet: Set<string>;
  selectedCount: number;
  query: string;
  onQueryChange: (value: string) => void;
  onToggle: (taskId: string) => void;
  onClear: () => void;
  categories?: Category[];
  categoryFilter?: string;
  onCategoryChange?: (value: string) => void;
}) {
  const { t, locale } = useLanguage();
  return (
    <>
      <div className="project-picker-header">
        <label className="search-field project-picker-search">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            value={query}
            placeholder={t("筛选题目（已选置顶）…")}
            onChange={(event) => onQueryChange(event.target.value)}
          />
        </label>
        <div className="project-picker-actions">
          <span className="muted">{t("已选 {0}/100", selectedCount)}</span>
          <button type="button" className="text-button" onClick={onClear}>
            {t("清空")}
          </button>
        </div>
      </div>
      {categories && onCategoryChange && (
        <CompactCategoryFilter categories={categories} value={categoryFilter ?? ""} onChange={onCategoryChange} />
      )}
      <div className="project-task-list project-task-list-tall">
        {tasks.slice(0, MAX_SELECTABLE_TASKS).map((task) => {
          const checked = selectedSet.has(task.id);
          const hasDraft = Boolean(task.progress.draft_updated_at);
          return (
            <label key={task.id} className={`project-task-row ${checked ? "is-checked" : ""}`}>
              <input type="checkbox" checked={checked} onChange={() => onToggle(task.id)} />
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
        {!tasks.length && <p className="muted project-task-empty">{t("没有匹配的题目")}</p>}
      </div>
    </>
  );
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
  const rawSavedEnvs = providedSavedEnvs && providedSavedEnvs.length > 0 ? providedSavedEnvs : fallbackEnvs;
  const savedEnvs = useMemo(() => normalizeSavedLocalEnvs(rawSavedEnvs), [rawSavedEnvs]);
  const [step, setStep] = useState<1 | 2>(1);
  const [creationMode, setCreationMode] = useState<CreationMode>(() => {
    if (initialDocument) return "from_content";
    if (initialProject || initialPlan) return "existing_tasks";
    return "from_content";
  });

  const [availableDocs, setAvailableDocs] = useState<StoredDocument[]>(providedDocuments ?? []);
  const [selectedDocId, setSelectedDocId] = useState(initialDocument?.documentId || "");
  const [sourceContent, setSourceContent] = useState(initialDocument?.selection || "");
  const [problemCount, setProblemCount] = useState<number | null>(null);
  const [customCountInput, setCustomCountInput] = useState("");

  const [projectName, setProjectName] = useState(
    (initialProject ? localizedText(locale, t, initialProject.title, initialProject.title_en, "") : "") ||
      initialDocument?.documentTitle.replace(/\.[^.]+$/, "") ||
      (initialPlan ? localizedText(locale, t, initialPlan.title, initialPlan.title_en, "") : ""),
  );
  // Keep iteration request blank when editing an existing project so one-off prompts never overwrite the saved project description.
  const [goal, setGoal] = useState(
    initialProject
      ? ""
      : initialPlan
        ? localizedText(locale, t, initialPlan.description, initialPlan.description_en, "")
        : "",
  );
  const [studyPlanId, setStudyPlanId] = useState<string>(initialProject?.study_plan_id || initialPlan?.id || "");
  const [codeSource, setCodeSource] = useState<CodeSourceMode>(
    initialProject?.code_source || "passed_draft_or_solution",
  );
  const [envMode, setEnvMode] = useState<"reuse" | "venv">(initialProject?.env_mode || "reuse");
  const [localPython, setLocalPython] = useState(() => {
    if (initialProject?.local_python) return initialProject.local_python;
    if (typeof window === "undefined") return "";
    const envs =
      providedSavedEnvs && providedSavedEnvs.length > 0
        ? providedSavedEnvs
        : loadSavedLocalEnvs(readLocalPref(LOCAL_PYTHON_KEY));
    return getDefaultLocalEnv(envs)?.command || readLocalPref(LOCAL_PYTHON_KEY);
  });
  const [dataMode, setDataMode] = useState<DataMode>(initialProject?.data_mode || "synthetic");
  const [dataClips, setDataClips] = useState<DataClipDraft[]>(() => initialProject?.data_clips || []);
  const [dataLocalPath, setDataLocalPath] = useState(initialProject?.data_dir || "");
  const [expandedClipName, setExpandedClipName] = useState("");
  const clipInputRef = useRef<HTMLInputElement>(null);

  const [externalSourceDir, setExternalSourceDir] = useState(
    () => initialProject?.external_source_dir || (typeof window !== "undefined" ? readLocalPref(EXTERNAL_SOURCE_DIR_KEY) : ""),
  );
  const [externalDirHistory, setExternalDirHistory] = useState<string[]>(() => loadExternalDirHistory());
  const [isPickingFolder, setIsPickingFolder] = useState(false);
  const [folderPickNotice, setFolderPickNotice] = useState("");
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
  const [copiedRepairPrompt, setCopiedRepairPrompt] = useState(false);

  useEffect(() => {
    if (providedDocuments && providedDocuments.length > 0) return;
    const controller = new AbortController();
    void api<DocumentLibrary>("/documents", { signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted && res?.documents) setAvailableDocs(res.documents);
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

  const isIterating = Boolean(initialProject);
  const canGeneratePrompt = isIterating
    ? true
    : creationMode === "from_content"
      ? Boolean(selectedDocId || sourceContent.trim() || contextTree.trim() || contextFiles.length > 0)
      : selectedIds.length > 0;

  function applyStudyPlan(planId: string) {
    setStudyPlanId(planId);
    if (!planId) return;
    const found = plans.find((p) => p.id === planId);
    if (!found) return;
    setSelectedIds(found.items.map((item) => item.task_id).slice(0, 40));
    if (!projectName.trim()) setProjectName(localizedText(locale, t, found.title, found.title_en, ""));
    if (!goal.trim()) setGoal(localizedText(locale, t, found.description, found.description_en, ""));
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
      prev.includes(taskId)
        ? prev.filter((id) => id !== taskId)
        : prev.length >= MAX_SELECTABLE_TASKS
          ? prev
          : [...prev, taskId],
    );
  }

  function buildDataClipsPayload() {
    if (dataMode !== "real") return [];
    return dataClips.map((clip) => ({
      filename: clip.filename,
      total_bytes: clip.total_bytes,
      preview_text: clip.preview_text,
      local_path: clip.local_path.trim(),
    }));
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
    if (contextFiles.some((f) => f.path === cand.path)) {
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
      const clipsPayload = buildDataClipsPayload();
      const pyClean = localPython.trim();
      const extDirClean = externalSourceDir.trim();
      if (pyClean) {
        try { window.localStorage.setItem(LOCAL_PYTHON_KEY, pyClean); } catch { /* optional */ }
      }
      if (extDirClean) {
        setExternalDirHistory(rememberExternalDir(extDirClean));
      }
      const sharedPayload = {
        project_id: initialProject?.id ?? null,
        project_name: projectName.trim(),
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
      };
      const payload = isIterating
        ? {
            ...sharedPayload,
            mode: "existing_tasks",
            document_id: selectedDocId || null,
            source_content: sourceContent.trim(),
            problem_count: problemCount,
            study_plan_id: studyPlanId || null,
            task_ids: selectedIds,
            module_context_mode: moduleContextMode,
          }
        : creationMode === "from_content"
          ? {
              ...sharedPayload,
              mode: "from_content",
              document_id: selectedDocId || null,
              source_content: sourceContent.trim(),
              problem_count: problemCount,
            }
          : {
              ...sharedPayload,
              mode: "existing_tasks",
              study_plan_id: studyPlanId || null,
              task_ids: selectedIds,
              module_context_mode: moduleContextMode,
            };

      const result = await api<{
        filename: string;
        module_count: number;
        draft_count: number;
        has_source_content?: boolean;
        bundle_markdown: string;
      }>("/projects/prompt-bundle", { method: "POST", body: JSON.stringify(payload) });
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
        const contextLabel =
          moduleContextMode === "full"
            ? t("完整源码 ({0} 个模块)", result.module_count)
            : selectedIds.length > 0
              ? t("结构签名 + {0} 个完整源码", selectedIds.length)
              : t("目录结构 + 公开签名");
        const sourceSuffix = result.has_source_content ? t(" + 新参考内容") : "";
        setBundleNotice(
          isIterating
            ? t("已复制迭代提示词（{0}{1}）！发给 Web AI 后，将返回的 JSON 贴回下方即可一键更新项目。", contextLabel, sourceSuffix)
            : creationMode === "from_content"
              ? result.module_count > 0
                ? t("已复制「项目 + {0} 道配套题目」提示词！发给 Web AI 后，将返回的 JSON 贴回下方即可一次性入库。", result.module_count)
                : t("已复制「项目 + 自适应配套题目」提示词！发给 Web AI 后，将返回的 JSON 贴回下方即可一次性入库。")
              : t("已复制 {0} 个模块组装包（含 {1} 份个人草稿），去 Web AI 发送后直接贴回下方。", result.module_count, result.draft_count),
        );
        setStep(2);
        window.setTimeout(() => setCopiedBundle(false), 3000);
        return;
      }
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
          data_clips: buildDataClipsPayload(),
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

  const suggestedExternalDirs = useMemo(() => {
    const candidates: string[] = [];
    const seenCanonical = new Set<string>();
    const add = (raw?: string) => {
      const cleaned = (raw || "").trim().replace(/[\\/]+$/, "");
      if (!cleaned) return;
      const canonical = toWslPosixPath(cleaned).toLowerCase();
      if (seenCanonical.has(canonical)) return;
      seenCanonical.add(canonical);
      candidates.push(cleaned);
    };
    add(initialProject?.external_source_dir);
    for (const saved of externalDirHistory) add(saved);
    const envs =
      providedSavedEnvs && providedSavedEnvs.length > 0
        ? providedSavedEnvs
        : typeof window !== "undefined"
          ? loadSavedLocalEnvs(readLocalPref(LOCAL_PYTHON_KEY))
          : [];
    for (const env of envs) {
      const m = env.command.match(/^cd\s+(.+?)\s*&&\s*uv\s+run/i);
      if (m?.[1]) add(m[1].trim());
    }
    return candidates.slice(0, 6);
  }, [externalDirHistory, initialProject?.external_source_dir, providedSavedEnvs]);

  const externalDirChipLabels = useMemo(() => {
    const baseCounts = new Map<string, number>();
    for (const p of suggestedExternalDirs) {
      const base = p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p;
      baseCounts.set(base.toLowerCase(), (baseCounts.get(base.toLowerCase()) ?? 0) + 1);
    }
    return new Map(
      suggestedExternalDirs.map((p) => {
        const base = p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p;
        if ((baseCounts.get(base.toLowerCase()) ?? 0) <= 1) return [p, base];
        const envTag = /^[A-Za-z]:[\\/]/.test(p) ? "Win" : p.startsWith("~") || p.startsWith("/") ? "WSL" : "";
        return [p, envTag ? `${envTag} · ${base}` : p];
      }),
    );
  }, [suggestedExternalDirs]);

  async function pickExternalFolderNative() {
    setIsPickingFolder(true);
    setFolderPickNotice("");
    try {
      const resp = await fetch("http://127.0.0.1:4190/pick-folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ initial_dir: externalSourceDir.trim() }),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const payload = (await resp.json()) as { ok?: boolean; path?: string; cancelled?: boolean; detail?: string };
      if (!payload.ok) throw new Error(payload.detail || "Folder picker unavailable");
      if (payload.path && !payload.cancelled) {
        setExternalSourceDir(payload.path);
        setExternalDirHistory(rememberExternalDir(payload.path));
      }
    } catch {
      setFolderPickNotice(t("未检测到本机伴侣，请先运行 connect-torchcode-local.bat，或直接点下方常用路径 / 手动粘贴路径。"));
    } finally {
      setIsPickingFolder(false);
    }
  }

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
            {!isIterating && (
              <div className="project-mode-cards" role="radiogroup" aria-label={t("项目创建方式")}>
                <button
                  type="button"
                  className={`project-mode-card ${creationMode === "from_content" ? "is-active" : ""}`}
                  aria-pressed={creationMode === "from_content"}
                  onClick={() => setCreationMode("from_content")}
                >
                  <span className="project-mode-icon"><FileText size={16} /></span>
                  <span className="project-mode-copy">
                    <strong>{t("从文档 / 内容生成（项目 + 题目）")}</strong>
                    <small>{t("选书架文档或贴入资料，一次同时产出练习题与可运行项目")}</small>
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
                    <strong>{t("从现有题库组装")}</strong>
                    <small>{t("挑选题集或已写草稿的题目，拼装成端到端实验")}</small>
                  </span>
                </button>
              </div>
            )}

            <div className="project-meta-stack">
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
                {t(isIterating ? "本次迭代需求（改脚本 / 新增题目）" : "实验目标（可选）")}
                <textarea
                  className="field project-goal-textarea"
                  rows={isIterating ? 3 : 2}
                  value={goal}
                  placeholder={t(
                    isIterating
                      ? "例如：新增 Problem (nsys_profile) 题目模块并串联进 experiment.py，或直接粘贴需要修改的脚本要点 / 报错日志…"
                      : "说明最终想跑通的实验目标、评估指标或输出形式（支持多行）",
                  )}
                  onChange={(event) => setGoal(event.target.value)}
                  maxLength={4000}
                />
              </label>
            </div>

            {(isIterating || creationMode === "from_content") && (
              <div className="project-content-panel">
                <div className="project-export-grid">
                  <div className="form-label">
                    {t("关联书架文档（可选）")}
                    <Select
                      value={selectedDocId || "__none__"}
                      onValueChange={(val) => handleDocSelect(val === "__none__" ? "" : val)}
                    >
                      <SelectTrigger aria-label={t("关联书架文档（可选）")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">{t("不选文档，直接粘贴内容…")}</SelectItem>
                        {availableDocs.map((doc) => (
                          <SelectItem key={doc.id} value={doc.id}>
                            {documentTitle(doc, locale)} ({doc.format.toUpperCase()})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="form-label">
                    {t(isIterating ? "同步新增配套题数" : "同步生成配套题数")}
                    <div className="project-count-row">
                      <Select
                        value={
                          problemCount === null
                            ? "auto"
                            : [0, 1, 2, 4, 8].includes(problemCount) && (problemCount !== 0 || isIterating)
                              ? String(problemCount)
                              : "custom"
                        }
                        onValueChange={(val) => {
                          if (val === "auto") {
                            setProblemCount(null);
                            setCustomCountInput("");
                          } else if (val === "custom") {
                            const fallback = problemCount && problemCount > 0 ? problemCount : 3;
                            setProblemCount(fallback);
                            setCustomCountInput(String(fallback));
                          } else {
                            const parsed = Number(val);
                            setProblemCount(parsed);
                            setCustomCountInput(parsed > 0 ? String(parsed) : "");
                          }
                        }}
                      >
                        <SelectTrigger aria-label={t(isIterating ? "同步新增配套题数" : "同步生成配套题数")}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="auto">{t("AI 自定（推荐）")}</SelectItem>
                          {isIterating && (
                            <SelectItem value="0">{t("0 题（仅改脚本 / 调整现有模块）")}</SelectItem>
                          )}
                          {[1, 2, 4, 8].map((count) => (
                            <SelectItem key={count} value={String(count)}>
                              {t("{0} 题", count)}
                            </SelectItem>
                          ))}
                          <SelectItem value="custom">{t("自定义数量 (1–100)…")}</SelectItem>
                        </SelectContent>
                      </Select>
                      {problemCount !== null && !([0, 1, 2, 4, 8].includes(problemCount) && (problemCount !== 0 || isIterating)) && (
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
                      )}
                    </div>
                  </div>
                </div>

                <label className="form-label">
                  {selectedDocId
                    ? t("补充重点 / 选中片段（可选，将与文档全文合并发给 Web AI）")
                    : t(isIterating ? "粘贴新作业要求、论文片段或补充说明（可选，不填则仅按迭代需求改脚本）" : "粘贴论文片段、作业要求或项目想法")}
                  <textarea
                    className="field"
                    rows={isIterating ? 4 : 5}
                    value={sourceContent}
                    placeholder={
                      selectedDocId
                        ? t("例如：重点聚焦第 2 章 IsoFLOPs 拟合与幂律外推，生成对应练习题与训练脚本…")
                        : isIterating
                          ? t("粘贴要追加的新作业段落、论文公式或报错日志（可留空，下方可同时控制是否附带已有模块完整源码）…")
                          : t("粘贴任意论文段落、课程作业或思路，Web AI 会自动拆成配套练习题 + 完整可运行项目…")
                    }
                    onChange={(event) => setSourceContent(event.target.value)}
                  />
                </label>
              </div>
            )}

            {isIterating && initialProject && (
              <details className="project-advanced-details">
                <summary className="project-advanced-summary">
                  <span><Layers size={14} aria-hidden="true" />{t("已有项目与模块源码粒度")}</span>
                  <span className="project-advanced-badges">
                    <span>
                      {moduleContextMode === "structure"
                        ? t("仅目录 + {0} 个签名（省 Token）", initialProject.modules.length)
                        : t("附带 {0} 个完整源码", selectedIds.length)}
                    </span>
                    {moduleContextMode === "structure" && selectedIds.length > 0 && (
                      <>
                        <span>·</span>
                        <span>{t("另附 {0} 题源码", selectedIds.length)}</span>
                      </>
                    )}
                  </span>
                </summary>
                <div className="project-advanced-body">
                  <div className="project-env-row">
                    <span className="project-env-label">{t("发送粒度")}</span>
                    <button
                      type="button"
                      className={`project-pill ${moduleContextMode === "structure" ? "is-active" : ""}`}
                      onClick={() => setModuleContextMode("structure")}
                    >
                      {t("仅目录 + 公开签名（推荐 · 省 Token）")}
                    </button>
                    <button
                      type="button"
                      className={`project-pill ${moduleContextMode === "full" ? "is-active" : ""}`}
                      onClick={() => {
                        setModuleContextMode("full");
                        if (initialProject.modules.length && selectedIds.length === 0) {
                          setSelectedIds(initialProject.modules.map((m) => m.task_id).slice(0, 40));
                        }
                      }}
                    >
                      {t("附带所选模块完整源码")}
                    </button>
                  </div>

                  {moduleContextMode === "structure" ? (
                    <div className="project-structure-card">
                      <div className="project-structure-head">
                        <div className="project-structure-title-row">
                          <strong>
                            <FolderTree size={14} aria-hidden="true" />
                            <span>{t("自动附带目录树、公开签名与最新脚本")}</span>
                            <code className="project-structure-slug">{`${initialProject.slug}/`}</code>
                          </strong>
                          <span className="project-structure-count">
                            {t("{0} 模块 · {1} 脚本", initialProject.modules.length, initialProject.files.length)}
                          </span>
                        </div>
                        <small>{t("可结合上方新文档或要求一起发送；如需让 Web AI 细看某几题实现，可切「附带所选模块完整源码」或在下方单选。")}</small>
                      </div>
                      <div className="project-structure-file-grid" role="list">
                        {initialProject.modules.map((m, idx) => {
                          const relPath = `modules/${m.module}.py`;
                          const shortName = m.module.replace(/^m\d+_/, "") + ".py";
                          const badge = `M${String(idx + 1).padStart(2, "0")}`;
                          return (
                            <span
                              key={m.task_id}
                              role="listitem"
                              className="project-structure-file-item"
                              title={m.title ? `${relPath} — ${m.title}` : relPath}
                            >
                              <span className="project-structure-file-tag is-module">{badge}</span>
                              <code>{shortName}</code>
                            </span>
                          );
                        })}
                        {initialProject.files.map((f) => (
                          <span
                            key={f.path}
                            role="listitem"
                            className="project-structure-file-item is-script"
                            title={f.path}
                          >
                            <span className="project-structure-file-tag is-script">PY</span>
                            <code>{f.path}</code>
                          </span>
                        ))}
                      </div>
                      <details className="project-structure-extra">
                        <summary>
                          {t("可选：额外勾选特定题目附带完整源码（当前已选 {0} 题，0 题也可直接生成）", selectedIds.length)}
                        </summary>
                        <div className="project-picker-stack" style={{ marginTop: 8 }}>
                          <ProjectTaskPicker
                            tasks={visibleTasks}
                            selectedSet={selectedSet}
                            selectedCount={selectedIds.length}
                            query={query}
                            onQueryChange={setQuery}
                            onToggle={toggleTask}
                            onClear={() => setSelectedIds([])}
                          />
                        </div>
                      </details>
                    </div>
                  ) : (
                    <>
                      <div className="project-iterate-picker-bar">
                        <div className="form-label" style={{ flex: "1 1 220px" }}>
                          {t("从题集快速带入")}
                          <Select
                            value={studyPlanId || "__none__"}
                            onValueChange={(val) => applyStudyPlan(val === "__none__" ? "" : val)}
                          >
                            <SelectTrigger aria-label={t("从题集快速带入")}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="__none__">{t("自由挑选题目…")}</SelectItem>
                              {plans.map((p) => (
                                <SelectItem key={p.id} value={p.id}>
                                  {localizedText(locale, t, p.title, p.title_en, t("未命名题集"))} ({p.items.length})
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        {initialProject.modules.length > 0 && (
                          <button
                            type="button"
                            className="button button-small"
                            onClick={() => setSelectedIds(initialProject.modules.map((m) => m.task_id).slice(0, 40))}
                          >
                            <Layers size={13} />
                            {t("全选本项目 {0} 个模块", initialProject.modules.length)}
                          </button>
                        )}
                      </div>
                      <ProjectTaskPicker
                        tasks={visibleTasks}
                        selectedSet={selectedSet}
                        selectedCount={selectedIds.length}
                        query={query}
                        onQueryChange={setQuery}
                        onToggle={toggleTask}
                        onClear={() => setSelectedIds([])}
                        categories={categories}
                        categoryFilter={categoryFilter}
                        onCategoryChange={setCategoryFilter}
                      />
                    </>
                  )}
                </div>
              </details>
            )}

            {!isIterating && creationMode === "existing_tasks" && (
              <div className="project-picker-stack">
                <div className="project-env-row">
                  <span className="project-env-label">{t("发送给 Web AI 的模块粒度")}</span>
                  <button
                    type="button"
                    className={`project-pill ${moduleContextMode === "structure" ? "is-active" : ""}`}
                    onClick={() => setModuleContextMode("structure")}
                  >
                    {t("仅目录 + 公开签名（推荐 · 省 Token）")}
                  </button>
                  <button
                    type="button"
                    className={`project-pill ${moduleContextMode === "full" ? "is-active" : ""}`}
                    onClick={() => setModuleContextMode("full")}
                  >
                    {t("附带所选模块完整源码")}
                  </button>
                </div>
                <div className="project-iterate-picker-bar">
                  <div className="form-label" style={{ flex: "1 1 220px" }}>
                    {t("从题集快速带入")}
                    <Select
                      value={studyPlanId || "__none__"}
                      onValueChange={(val) => applyStudyPlan(val === "__none__" ? "" : val)}
                    >
                      <SelectTrigger aria-label={t("从题集快速带入")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">{t("自由挑选题目…")}</SelectItem>
                        {plans.map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {localizedText(locale, t, p.title, p.title_en, t("未命名题集"))} ({p.items.length})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <ProjectTaskPicker
                  tasks={visibleTasks}
                  selectedSet={selectedSet}
                  selectedCount={selectedIds.length}
                  query={query}
                  onQueryChange={setQuery}
                  onToggle={toggleTask}
                  onClear={() => setSelectedIds([])}
                  categories={categories}
                  categoryFilter={categoryFilter}
                  onCategoryChange={setCategoryFilter}
                />
              </div>
            )}

            <details className="project-advanced-details">
              <summary className="project-advanced-summary">
                <span>
                  <FolderTree size={14} aria-hidden="true" />
                  {t("外部参考仓库（只读拷贝源，可选）")}
                </span>
                <span className="project-advanced-badges">
                  <span>
                    {externalSourceDir.trim()
                      ? externalSourceDir.trim().replace(/[\\/]+$/, "").split(/[\\/]/).pop() || externalSourceDir.trim()
                      : t("未设置")}
                  </span>
                  {(contextTree || contextFiles.length > 0) && (
                    <>
                      <span>·</span>
                      <span>
                        {[
                          contextTree ? t("已传目录树") : "",
                          contextFiles.length > 0 ? t("{0} 个参考文件", contextFiles.length) : "",
                        ].filter(Boolean).join(" / ")}
                      </span>
                    </>
                  )}
                </span>
              </summary>
              <div className="project-advanced-body">
                <div className="project-context-head">
                  <div className="project-context-title">
                    <small>{t("只需传目录树或 pyproject.toml，Web AI 会把需保留的外部文件写进自动拷贝命令，绝不在此建 .venv")}</small>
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

                <div className="form-label project-ext-dir-row">
                  <span>{t("外部仓库本机路径（支持选择本地文件夹，或填写 Windows F:\\... / WSL2 ~/...）")}</span>
                  <div className="project-ext-dir-input-row">
                    <input
                      className="field project-mono-input"
                      aria-label={t("外部仓库本机路径")}
                      value={externalSourceDir}
                      placeholder={t("如：F:\\Desktop\\job\\agent\\assignment2-systems-main 或 ~/assignment2-systems-main")}
                      onChange={(event) => {
                        setExternalSourceDir(event.target.value);
                        setFolderPickNotice("");
                      }}
                      maxLength={400}
                    />
                    <button
                      type="button"
                      className="button button-small"
                      disabled={isPickingFolder}
                      onClick={() => void pickExternalFolderNative()}
                      title={t("调用系统文件夹选择器（需本机伴侣运行中）")}
                    >
                      <FolderOpen size={14} aria-hidden="true" />
                      {t(isPickingFolder ? "选择中…" : "选择目录…")}
                    </button>
                  </div>
                  {suggestedExternalDirs.length > 0 && (
                    <div className="project-ext-dir-chips" role="group" aria-label={t("常用本地仓库路径")}>
                      <span className="project-ext-dir-chips-label">{t("快捷选择：")}</span>
                      {suggestedExternalDirs.map((dirPath) => {
                        const isSelected = externalSourceDir.trim().replace(/[\\/]+$/, "") === dirPath;
                        const shortLabel = externalDirChipLabels.get(dirPath) ?? dirPath;
                        return (
                          <button
                            key={dirPath}
                            type="button"
                            className={`project-ext-dir-chip ${isSelected ? "is-active" : ""}`}
                            title={dirPath}
                            onClick={() => {
                              setExternalSourceDir(dirPath);
                              setExternalDirHistory(rememberExternalDir(dirPath));
                              setFolderPickNotice("");
                            }}
                          >
                            <code>{shortLabel}</code>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {folderPickNotice && <span className="muted project-ext-dir-notice">{folderPickNotice}</span>}
                  {externalSourceDir.trim() && toWslPosixPath(externalSourceDir) !== externalSourceDir.trim() && (
                    <span className="project-parsed-hint">
                      <Check size={12} aria-hidden="true" />
                      {t("WSL2 自动映射只读路径：{0}", toWslPosixPath(externalSourceDir))}
                    </span>
                  )}
                </div>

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
            </details>

            <details className="project-advanced-details">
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
                  <div className="project-export-grid">
                    <div className="form-label">
                      {t("选择本机环境")}
                      <Select
                        value={localPython.trim() || AUTO_WSL_UV_CMD}
                        onValueChange={(val) => setLocalPython(val)}
                      >
                        <SelectTrigger aria-label={t("选择已保存的本机环境")}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {savedEnvs
                            .filter((env) => env.command.trim() !== AUTO_WSL_UV_CMD)
                            .map((env) => (
                              <SelectItem key={env.id} value={env.command.trim()}>
                                {env.name}
                              </SelectItem>
                            ))}
                          <SelectItem value={AUTO_WSL_UV_CMD}>
                            {t("WSL2 自动独立环境（内置兜底）")}
                          </SelectItem>
                          {localPython.trim() &&
                            localPython.trim() !== AUTO_WSL_UV_CMD &&
                            !savedEnvs.some((env) => env.command.trim() === localPython.trim()) && (
                              <SelectItem value={localPython.trim()}>
                                {localPython.trim()}
                              </SelectItem>
                            )}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="form-label">
                      {t("代码来源")}
                      <Select
                        value={codeSource}
                        onValueChange={(val) => setCodeSource(val as CodeSourceMode)}
                      >
                        <SelectTrigger aria-label={t("代码来源")}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="passed_draft_or_solution">{t("优先已通过草稿（未通过用参考解）")}</SelectItem>
                          <SelectItem value="draft_or_solution">{t("优先任意草稿（含未测试）")}</SelectItem>
                          <SelectItem value="solution">{t("全部使用参考解")}</SelectItem>
                          <SelectItem value="draft_only">{t("仅导出我的草稿")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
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
              {isIterating
                ? t("支持极简增量补丁（torchcode-project-patch/v1，只写新增题目与 file_edits 局部修改，旧模块与未改动脚本 100% 自动保留，防输出过长截断），同时也兼容完整 JSON 蓝图。")
                : t("粘贴 Web AI 返回的完整回复（支持 ```json 代码块；新题自动支持「轻松学 · 直觉模式」与公式渲染）。如果 JSON 中带有 problems，系统会一次性同时导入新题目并更新或创建项目。")}
            </p>
            <textarea
              className="field project-json-input"
              rows={10}
              value={rawJson}
              placeholder={
                isIterating
                  ? '{\n  "schema_version": "torchcode-project-patch/v1",\n  "problems": [...],\n  "add_modules": [{"problem_key": "...", "module": "m12_...", "role": "..."}],\n  "file_edits": [{"path": "experiment.py", "edits": [{"find": "...", "replace": "..."}]}]\n}'
                  : '{\n  "schema_version": "torchcode-project-plan/v1",\n  "title": "CS336 Scaling Laws Lab",\n  "problems": [...],\n  "modules": [...],\n  "files": [{"path": "experiment.py", "content": "..."}]\n}'
              }
              onChange={(event) => {
                setRawJson(event.target.value);
                setPreview(null);
                setError("");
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
                {preview.patch_summary?.is_patch && (
                  <p className="project-patch-pill" role="status">
                    <Sparkles size={13} aria-hidden="true" />
                    <span>
                      {t(
                        "增量补丁合并预览：自动保留 {0} 个旧模块 · 新增 {1} 个模块 · 局部修改 {2} 个脚本 · 保留 {3} 个未改动文件",
                        preview.patch_summary.preserved_modules_count ?? 0,
                        preview.patch_summary.added_modules_count ?? 0,
                        preview.patch_summary.edited_files?.length ?? 0,
                        preview.patch_summary.preserved_files_count ?? 0,
                      )}
                    </span>
                  </p>
                )}
                {preview.auto_repairs && preview.auto_repairs.length > 0 && (
                  <p className="project-patch-pill" role="status">
                    <Check size={13} aria-hidden="true" />
                    <span>{t("已自动修复常见 AI JSON 问题：{0}（无需返工，可直接导入）", preview.auto_repairs.join("；"))}</span>
                  </p>
                )}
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
                            <span>{localizedText(locale, t, prob.title, prob.title_en, prob.title)}</span>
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
            {error && (
              <div className="project-error-diag" role="alert">
                <pre className="project-error-diag-pre">{error}</pre>
                <div className="project-error-diag-actions">
                  <button
                    type="button"
                    className="button button-small"
                    onClick={async () => {
                      const repairPrompt = [
                        "你刚才返回的 TorchCode 项目 JSON 未通过校验，具体报错如下：",
                        "",
                        "```text",
                        error,
                        "```",
                        "",
                        isIterating
                          ? "请严格改为极简增量补丁格式 `torchcode-project-patch/v1` 重新输出：不要重复输出已有旧模块、元信息或未改动的几百行旧代码；修改已有脚本请用 `file_edits`（提供唯一 2-4 行原文 find 锚点 + replace），确保输出简短完整不被截断，字符串内 LaTeX 反斜杠双写为 `\\\\`。"
                          : "请仅修复上述报错并重新输出完整合法 RFC 8259 JSON（字符串内 LaTeX 反斜杠双写为 `\\\\`，不要在 JSON 外写多余说明）。",
                      ].join("\n");
                      try {
                        await navigator.clipboard.writeText(repairPrompt);
                        setCopiedRepairPrompt(true);
                        window.setTimeout(() => setCopiedRepairPrompt(false), 2400);
                      } catch {
                        /* ignore clipboard failure */
                      }
                    }}
                  >
                    {copiedRepairPrompt ? <Check size={13} /> : <Copy size={13} />}
                    {copiedRepairPrompt ? t("已复制修复提示") : t("复制报错发给 AI 秒修")}
                  </button>
                </div>
              </div>
            )}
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
