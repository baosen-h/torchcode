"use client";

import "@/app/worksheet.css";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  AlertCircle,
  BookOpen,
  Download,
  FileText,
  FolderKanban,
  Layers,
  ListTree,
  Play,
  RefreshCw,
  Terminal,
} from "lucide-react";
import { toast } from "sonner";
import { api, apiResponse, errorMessage, problemTitle, type Library, type TaskDetails } from "@/lib/api";
import {
  documentTitle,
  type DocumentLibrary as DocLib,
  type DocumentPreview,
  type StoredDocument,
} from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";
import type { ProjectCategory, SavedProject } from "@/lib/project-helpers";
import { useLibrary } from "./library-provider";
import { DialogLoading, LoadingState } from "./loading-state";
import { WorksheetCodeBlock } from "./worksheet-code-block";
import {
  WorksheetIndexDrawer,
  type IndexFilterKind,
  type WorksheetRef,
} from "./worksheet-index-drawer";

const DocumentReader = dynamic(
  () => import("./document-reader").then((m) => m.DocumentReader),
  { loading: () => <LoadingState /> },
);
const ProjectAssemblerModal = dynamic(
  () => import("./project-assembler-modal").then((m) => m.ProjectAssemblerModal),
  { loading: DialogLoading },
);
const LocalCompanionModal = dynamic(
  () => import("./local-companion-modal").then((m) => m.LocalCompanionModal),
  { loading: DialogLoading },
);
const TaskForm = dynamic(
  () => import("./task-form").then((m) => m.TaskForm),
  { loading: DialogLoading },
);
const ProblemImport = dynamic(
  () => import("./problem-import").then((m) => m.ProblemImport),
  { loading: DialogLoading },
);

const ACTIVE_SHEET_KEY = "torchcode:active_worksheet_v1";

function loadSavedWorksheetRef(): WorksheetRef | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = JSON.parse(window.localStorage.getItem(ACTIVE_SHEET_KEY) || "null");
    if (
      raw &&
      typeof raw.id === "string" &&
      (raw.kind === "project" || raw.kind === "document" || raw.kind === "plan" || raw.kind === "problem")
    ) {
      return raw as WorksheetRef;
    }
  } catch { /* ignore */ }
  return null;
}

function saveWorksheetRef(ref: WorksheetRef) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ACTIVE_SHEET_KEY, JSON.stringify(ref));
  } catch { /* ignore */ }
}

export function WorksheetHost({
  initialRef = null,
  initialLibrary = null,
  initialTask = null,
  initialDocLibrary = null,
  initialProjectsData = null,
  openIndexFilter = null,
}: {
  initialRef?: WorksheetRef | null;
  initialLibrary?: Library | null;
  initialTask?: TaskDetails | null;
  initialDocLibrary?: DocLib | null;
  initialProjectsData?: { projects: SavedProject[]; categories?: ProjectCategory[] } | null;
  openIndexFilter?: IndexFilterKind | null;
}) {
  const { locale } = useLanguage();
  const zh = locale === "zh-CN";
  const {
    account,
    tasks: liveTasks,
    study_plans: livePlans,
    categories,
    isLoading: libraryLoading,
    seedLibrary,
    refresh: refreshLibrary,
  } = useLibrary();

  useEffect(() => {
    if (initialLibrary) seedLibrary(initialLibrary);
  }, [initialLibrary, seedLibrary]);

  const tasks = useMemo(
    () => (liveTasks.length || !libraryLoading ? liveTasks : (initialLibrary?.tasks ?? [])),
    [liveTasks, libraryLoading, initialLibrary],
  );
  const plans = useMemo(
    () => (livePlans?.length || !libraryLoading ? (livePlans ?? []) : (initialLibrary?.study_plans ?? [])),
    [livePlans, libraryLoading, initialLibrary],
  );

  const [projects, setProjects] = useState<SavedProject[]>(() => initialProjectsData?.projects ?? []);
  const [docLibrary, setDocLibrary] = useState<DocLib | null>(initialDocLibrary);
  const [explicitRef, setExplicitRef] = useState<WorksheetRef | null>(initialRef);
  const [indexOpen, setIndexOpen] = useState(Boolean(openIndexFilter));
  const [activeCodeBlockId, setActiveCodeBlockId] = useState<string>("");
  const [staleModules, setStaleModules] = useState<string[]>([]);
  const [showSystemCompanion, setShowSystemCompanion] = useState(false);
  const [assemblerTarget, setAssemblerTarget] = useState<SavedProject | null | undefined>(undefined);
  const [isCreatingTask, setIsCreatingTask] = useState(false);
  const [isImportingTasks, setIsImportingTasks] = useState(false);
  const [exportingZip, setExportingZip] = useState(false);
  const [docPreviews] = useState(() => new Map<string, DocumentPreview>());
  const hydratedSavedRef = useRef(false);

  const canEdit = account?.role !== "guest";

  // Fetch projects + documents metadata cleanly in parallel if not SSR-seeded
  const reloadProjects = useCallback(async () => {
    try {
      const res = await api<{ projects: SavedProject[]; categories?: ProjectCategory[] }>("/projects");
      setProjects(res.projects ?? []);
    } catch { /* ignore */ }
  }, []);

  const reloadDocuments = useCallback(async () => {
    try {
      const res = await api<DocLib>("/documents");
      setDocLibrary(res);
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    if (!initialProjectsData) void reloadProjects();
    if (!initialDocLibrary) void reloadDocuments();
  }, [initialDocLibrary, initialProjectsData, reloadDocuments, reloadProjects]);

  useEffect(() => {
    if (initialRef || hydratedSavedRef.current) return;
    hydratedSavedRef.current = true;
    const saved = loadSavedWorksheetRef();
    if (saved) setExplicitRef(saved);
  }, [initialRef]);

  // Resolve the active Worksheet deterministically on first paint (never a dead card dashboard!)
  const activeRef: WorksheetRef | null = useMemo(() => {
    if (explicitRef) {
      if (explicitRef.kind === "project" && projects.some((p) => p.id === explicitRef.id)) return explicitRef;
      if (explicitRef.kind === "document" && (docLibrary?.documents ?? []).some((d) => d.id === explicitRef.id)) return explicitRef;
      if (explicitRef.kind === "plan" && plans.some((p) => p.id === explicitRef.id)) return explicitRef;
      if (explicitRef.kind === "problem" && (initialTask?.id === explicitRef.id || tasks.some((tk) => tk.id === explicitRef.id))) {
        return explicitRef;
      }
      if (initialRef) return initialRef;
    }
    if (projects.length > 0) return { kind: "project", id: projects[0].id };
    if ((docLibrary?.documents ?? []).length > 0) return { kind: "document", id: docLibrary!.documents[0].id };
    const attempted = tasks.find((tk) => tk.progress.status === "attempted");
    if (attempted) return { kind: "problem", id: attempted.id };
    if (tasks.length > 0) return { kind: "problem", id: tasks[0].id };
    return null;
  }, [docLibrary, explicitRef, initialRef, initialTask?.id, plans, projects, tasks]);

  function selectWorksheet(next: WorksheetRef) {
    setExplicitRef(next);
    setStaleModules([]);
    setActiveCodeBlockId("");
    saveWorksheetRef(next);
  }

  const activeProject =
    activeRef?.kind === "project" ? projects.find((p) => p.id === activeRef.id) ?? null : null;
  const activeDocument =
    activeRef?.kind === "document"
      ? (docLibrary?.documents ?? []).find((d) => d.id === activeRef.id) ?? null
      : null;
  const activePlan =
    activeRef?.kind === "plan" ? plans.find((p) => p.id === activeRef.id) ?? null : null;
  const activeProblem =
    activeRef?.kind === "problem" ? tasks.find((tk) => tk.id === activeRef.id) ?? null : null;

  const activeTitle = activeProject
    ? activeProject.title
    : activeDocument
      ? documentTitle(activeDocument, locale)
      : activePlan
        ? ((locale !== "zh-CN" && activePlan.title_en) || activePlan.title)
        : activeProblem
          ? problemTitle(activeProblem, locale)
          : initialTask
            ? problemTitle(initialTask, locale)
            : (zh ? "TorchCode 可计算工作表" : "TorchCode Computable Worksheet");

  const activeKindLabel =
    activeRef?.kind === "project"
      ? (zh ? "项目工作表" : "Project Sheet")
      : activeRef?.kind === "document"
        ? (zh ? "PDF 可计算文档" : "Computable PDF")
        : activeRef?.kind === "plan"
          ? (zh ? "题集工作表" : "Plan Sheet")
          : (zh ? "算子代码块" : "Operator Sheet");

  async function handleUploadPdf(file: File) {
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await apiResponse("/documents", { method: "POST", body: form });
      const created = (await res.json()) as StoredDocument;
      await reloadDocuments();
      selectWorksheet({ kind: "document", id: created.id });
      toast.success(zh ? `已上传并打开：${created.name}` : `Uploaded & opened: ${created.name}`);
    } catch (caught) {
      toast.error(errorMessage(caught));
    }
  }

  async function handleExportProjectZip(project: SavedProject) {
    setExportingZip(true);
    try {
      const res = await apiResponse(`/projects/${encodeURIComponent(project.id)}/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${project.slug || "torchcode-project"}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(zh ? `已导出 ${project.slug}.zip` : `Exported ${project.slug}.zip`);
    } catch (caught) {
      toast.error(errorMessage(caught));
    } finally {
      setExportingZip(false);
    }
  }

  const experimentFile = useMemo(
    () => activeProject?.files.find((f) => f.path.endsWith("experiment.py")) ?? activeProject?.files[0] ?? null,
    [activeProject],
  );

  return (
    <main className="ws-page" tabIndex={0}>
      {/* Single-Line Sheet Spine Bar */}
      <div className="ws-spine-bar">
        <div className="ws-spine-left">
          <button
            type="button"
            className="button button-small ws-index-trigger"
            data-sidebar-toggle="true"
            onClick={() => setIndexOpen(true)}
          >
            <ListTree size={14} />
            <span>{zh ? "切换工作表" : "Worksheets"}</span>
          </button>
          <span className="ws-kind-tag">
            {activeRef?.kind === "project" ? (
              <FolderKanban size={12} />
            ) : activeRef?.kind === "document" ? (
              <FileText size={12} />
            ) : activeRef?.kind === "plan" ? (
              <Layers size={12} />
            ) : (
              <BookOpen size={12} />
            )}
            {activeKindLabel}
          </span>
          <h1 className="ws-sheet-title">{activeTitle}</h1>
        </div>

        <div className="ws-spine-right">
          {activeProject && (
            <>
              <button
                type="button"
                className="button button-small"
                onClick={() => setAssemblerTarget(activeProject)}
              >
                <RefreshCw size={13} />
                {zh ? "AI 迭代" : "AI Iterate"}
              </button>
              <button
                type="button"
                className="button button-small"
                disabled={exportingZip}
                onClick={() => void handleExportProjectZip(activeProject)}
              >
                <Download size={13} />
                {zh ? "导出 .zip" : "Export .zip"}
              </button>
              <button
                type="button"
                className="button button-primary button-small"
                onClick={() => setShowSystemCompanion(true)}
              >
                <Terminal size={13} />
                {zh ? "本机运行实验" : "Run Experiment"}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Main Continuous Computable Worksheet Body */}
      <div className={`ws-stream-viewport${activeRef?.kind === "document" ? " is-doc-sheet" : ""}`}>
        {!activeRef ? (
          <div className="ws-empty">
            <p>{zh ? "当前工作区还没有工作表。点击左上角「切换工作表」上传 PDF、新建项目或打开题目。" : "No worksheets yet. Open Worksheets above to upload a PDF, create a project, or open a problem."}</p>
            <button type="button" className="button button-primary" onClick={() => setIndexOpen(true)}>
              {zh ? "打开工作表索引" : "Open Worksheet Index"}
            </button>
          </div>
        ) : activeRef.kind === "document" && activeDocument && docLibrary ? (
          <DocumentReader
            key={activeDocument.id}
            document={activeDocument}
            isReadOnly={!canEdit}
            previews={docPreviews}
            onProgress={(id, page, zoom, scrollTop) => {
              setDocLibrary((prev) =>
                prev
                  ? {
                      ...prev,
                      documents: prev.documents.map((d) =>
                        d.id === id ? { ...d, page, zoom, scroll_top: scrollTop } : d,
                      ),
                    }
                  : prev,
              );
            }}
            onBackToShelf={() => setIndexOpen(true)}
            onCreateProject={() => setAssemblerTarget(null)}
          />
        ) : activeRef.kind === "project" && activeProject ? (
          <div className="ws-stream">
            {activeProject.description && (
              <section className="ws-project-brief">
                <p>{activeProject.description}</p>
                <div className="ws-project-meta-row">
                  <span>{activeProject.slug}/</span>
                  <span>{activeProject.modules.length} {zh ? "个串联代码模块" : "linked code modules"}</span>
                  <span>{activeProject.files.length} {zh ? "个实验脚本" : "experiment scripts"}</span>
                </div>
              </section>
            )}

            {activeProject.modules.map((mod, idx) => {
              const badge = `M${String(idx + 1).padStart(2, "0")}`;
              const isFocused = (activeCodeBlockId || activeProject.modules[0]?.task_id) === mod.task_id;
              return (
                <WorksheetCodeBlock
                  key={mod.task_id}
                  taskId={mod.task_id}
                  moduleBadge={badge}
                  isActive={isFocused}
                  defaultSpecOpen={idx === 0}
                  onActivate={() => setActiveCodeBlockId(mod.task_id)}
                  onCodeEdited={() => {
                    setStaleModules((prev) => (prev.includes(badge) ? prev : [...prev, badge]));
                  }}
                />
              );
            })}

            {/* Bottom System Run Block: experiment.py + Local WSL2 Runner right on the same Worksheet */}
            <section className="ws-system-block" aria-label={zh ? "端到端系统实验块" : "System Run Block"}>
              <div className="ws-system-head">
                <div className="ws-system-title">
                  <Terminal size={15} />
                  <strong>{experimentFile?.path || "experiment.py"}</strong>
                  <span className="ws-system-sub">{zh ? "端到端串联执行块（本地 WSL2 / GPU）" : "End-to-end experiment runner (Local WSL2 / GPU)"}</span>
                </div>
                <div className="ws-system-actions">
                  {staleModules.length > 0 && (
                    <span className="ws-stale-badge">
                      <AlertCircle size={13} />
                      {zh ? `${staleModules.join("、")} 已修改 · 建议重跑实验` : `${staleModules.join(", ")} modified · re-run recommended`}
                    </span>
                  )}
                  <button
                    type="button"
                    className="button button-primary button-small"
                    onClick={() => {
                      setStaleModules([]);
                      setShowSystemCompanion(true);
                    }}
                  >
                    <Play size={13} />
                    {zh ? "在本机运行 smoke / full" : "Run smoke / full locally"}
                  </button>
                </div>
              </div>
              {experimentFile && experimentFile.content && (
                <pre className="ws-system-code">
                  <code>{experimentFile.content.slice(0, 6000)}</code>
                </pre>
              )}
            </section>
          </div>
        ) : activeRef.kind === "plan" && activePlan ? (
          <div className="ws-stream">
            {activePlan.description && (
              <section className="ws-project-brief">
                <p>{(locale !== "zh-CN" && activePlan.description_en) || activePlan.description}</p>
              </section>
            )}
            {activePlan.items.map((item, idx) => {
              const isFocused = (activeCodeBlockId || activePlan.items[0]?.task_id) === item.task_id;
              return (
                <WorksheetCodeBlock
                  key={item.task_id}
                  taskId={item.task_id}
                  moduleBadge={`${String(idx + 1).padStart(2, "0")}`}
                  isActive={isFocused}
                  defaultSpecOpen={idx === 0}
                  onActivate={() => setActiveCodeBlockId(item.task_id)}
                />
              );
            })}
          </div>
        ) : (
          <div className="ws-stream">
            <WorksheetCodeBlock
              key={activeRef.id}
              taskId={activeRef.id}
              initialTask={initialTask?.id === activeRef.id ? initialTask : null}
              isActive
              defaultSpecOpen
              onActivate={() => setActiveCodeBlockId(activeRef.id)}
              onDeleted={() => {
                setExplicitRef(null);
                setIndexOpen(true);
              }}
            />
          </div>
        )}
      </div>

      {/* Unified Worksheet Index Drawer */}
      <WorksheetIndexDrawer
        open={indexOpen}
        activeRef={activeRef}
        initialFilter={openIndexFilter || "all"}
        projects={projects}
        documents={docLibrary?.documents ?? []}
        plans={plans}
        tasks={tasks}
        canEdit={canEdit}
        onSelect={selectWorksheet}
        onClose={() => setIndexOpen(false)}
        onUploadPdf={(file) => void handleUploadPdf(file)}
        onCreateProject={() => {
          setIndexOpen(false);
          setAssemblerTarget(null);
        }}
        onCreateProblem={() => {
          setIndexOpen(false);
          setIsCreatingTask(true);
        }}
        onImportProblems={() => {
          setIndexOpen(false);
          setIsImportingTasks(true);
        }}
      />

      {assemblerTarget !== undefined && (
        <ProjectAssemblerModal
          tasks={tasks}
          categories={categories}
          plans={plans}
          documents={docLibrary?.documents}
          initialProject={assemblerTarget}
          onSaved={(saved) => {
            setAssemblerTarget(undefined);
            void reloadProjects().then(() => {
              if (saved?.id) selectWorksheet({ kind: "project", id: saved.id });
            });
            void refreshLibrary().catch(() => undefined);
          }}
          onClose={() => setAssemblerTarget(undefined)}
        />
      )}

      {showSystemCompanion && activeProject && (
        <LocalCompanionModal
          projects={projects}
          initialSlug={activeProject.slug}
          onClose={() => setShowSystemCompanion(false)}
        />
      )}

      {isCreatingTask && (
        <TaskForm
          onClose={() => setIsCreatingTask(false)}
          onSaved={(created) => {
            setIsCreatingTask(false);
            void refreshLibrary().catch(() => undefined);
            selectWorksheet({ kind: "problem", id: created.id });
          }}
        />
      )}

      {isImportingTasks && (
        <ProblemImport
          onClose={() => setIsImportingTasks(false)}
          onImported={() => {
            setIsImportingTasks(false);
            void refreshLibrary().catch(() => undefined);
          }}
        />
      )}
    </main>
  );
}
