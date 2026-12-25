"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  Check,
  Clock3,
  FileText,
  FolderKanban,
  Layers,
  Plus,
  Search,
  Upload,
  X,
} from "lucide-react";
import { problemTitle, type StudyPlan, type Task } from "@/lib/api";
import { documentTitle, type StoredDocument } from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";
import type { SavedProject } from "@/lib/project-helpers";

export type WorksheetRef =
  | { kind: "project"; id: string }
  | { kind: "document"; id: string }
  | { kind: "plan"; id: string }
  | { kind: "problem"; id: string };

export type IndexFilterKind = "all" | "project" | "document" | "plan" | "problem";

export function WorksheetIndexDrawer({
  open,
  activeRef,
  initialFilter = "all",
  projects,
  documents,
  plans,
  tasks,
  canEdit,
  onSelect,
  onClose,
  onUploadPdf,
  onCreateProject,
  onCreateProblem,
  onImportProblems,
}: {
  open: boolean;
  activeRef: WorksheetRef | null;
  initialFilter?: IndexFilterKind;
  projects: SavedProject[];
  documents: StoredDocument[];
  plans: StudyPlan[];
  tasks: Task[];
  canEdit: boolean;
  onSelect: (ref: WorksheetRef) => void;
  onClose: () => void;
  onUploadPdf: (file: File) => void;
  onCreateProject: () => void;
  onCreateProblem: () => void;
  onImportProblems: () => void;
}) {
  const { t, locale } = useLanguage();
  const zh = locale === "zh-CN";
  const [filter, setFilter] = useState<IndexFilterKind>(initialFilter);
  const [query, setQuery] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const q = query.trim().toLowerCase();

  const filteredProjects = useMemo(
    () =>
      projects.filter(
        (p) => !q || `${p.title} ${p.slug} ${p.description}`.toLowerCase().includes(q),
      ),
    [projects, q],
  );

  const filteredDocs = useMemo(
    () =>
      documents.filter(
        (d) => !q || `${d.name} ${d.title_zh} ${d.title_en}`.toLowerCase().includes(q),
      ),
    [documents, q],
  );

  const filteredPlans = useMemo(
    () =>
      plans
        .filter((p) => p.category !== "daily")
        .filter((p) => !q || `${p.title} ${p.title_en || ""} ${p.description}`.toLowerCase().includes(q)),
    [plans, q],
  );

  const filteredTasks = useMemo(
    () =>
      tasks
        .filter((task) => !q || `${task.title} ${task.title_zh || ""} ${task.title_en || ""} ${task.search_text}`.toLowerCase().includes(q))
        .slice(0, q ? 60 : 40),
    [tasks, q],
  );

  if (!open) return null;

  const isSelected = (kind: WorksheetRef["kind"], id: string) =>
    activeRef?.kind === kind && activeRef.id === id;

  return (
    <div
      className="ws-index-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={zh ? "工作表索引" : "Worksheet Index"}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="ws-index-drawer">
        <div className="ws-index-head">
          <strong>{zh ? "工作表索引" : "Worksheets"}</strong>
          <button type="button" className="icon-button" aria-label={t("关闭")} onClick={onClose}>
            <X size={17} />
          </button>
        </div>

        <label className="ws-index-search">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            autoFocus
            aria-label={zh ? "搜索项目、PDF 文档、题集或题目" : "Search projects, PDFs, plans, or problems"}
            placeholder={zh ? "搜索项目、PDF、题集或题目…" : "Search projects, PDFs, plans, problems…"}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>

        {canEdit && (
          <div className="ws-index-create-row">
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,.doc,.docx,.md,.txt"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) onUploadPdf(file);
              }}
            />
            <button type="button" className="ws-chip-btn" onClick={() => fileRef.current?.click()}>
              <Upload size={13} />
              {zh ? "上传 PDF" : "Upload PDF"}
            </button>
            <button type="button" className="ws-chip-btn" onClick={onCreateProject}>
              <Plus size={13} />
              {zh ? "新建项目" : "New Project"}
            </button>
            <button type="button" className="ws-chip-btn" onClick={onCreateProblem}>
              <Plus size={13} />
              {zh ? "新建题目" : "New Problem"}
            </button>
            <button type="button" className="ws-chip-btn" onClick={onImportProblems}>
              <BookOpen size={13} />
              {zh ? "导入 JSON" : "Import JSON"}
            </button>
          </div>
        )}

        <div className="ws-index-tabs" role="tablist" aria-label={zh ? "按类型筛选工作表" : "Filter worksheets by type"}>
          {[
            { id: "all" as const, zh: "全部", en: "All" },
            { id: "project" as const, zh: `项目 (${projects.length})`, en: `Projects (${projects.length})` },
            { id: "document" as const, zh: `PDF (${documents.length})`, en: `PDFs (${documents.length})` },
            { id: "plan" as const, zh: `题集 (${plans.filter((p) => p.category !== "daily").length})`, en: `Plans` },
            { id: "problem" as const, zh: `题目 (${tasks.length})`, en: `Problems (${tasks.length})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={filter === tab.id}
              className={`ws-index-tab${filter === tab.id ? " is-active" : ""}`}
              onClick={() => setFilter(tab.id)}
            >
              {zh ? tab.zh : tab.en}
            </button>
          ))}
        </div>

        <div className="ws-index-list">
          {(filter === "all" || filter === "project") && filteredProjects.length > 0 && (
            <section className="ws-index-group">
              <h3>
                <FolderKanban size={13} />
                {zh ? "实战项目工作表" : "Project Worksheets"}
              </h3>
              {filteredProjects.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`ws-index-item${isSelected("project", p.id) ? " is-active" : ""}`}
                  onClick={() => {
                    onSelect({ kind: "project", id: p.id });
                    onClose();
                  }}
                >
                  <span>{p.title}</span>
                  <small>{p.modules.length} {zh ? "模块" : "mods"}</small>
                </button>
              ))}
            </section>
          )}

          {(filter === "all" || filter === "document") && filteredDocs.length > 0 && (
            <section className="ws-index-group">
              <h3>
                <FileText size={13} />
                {zh ? "可计算 PDF 文档" : "Computable PDFs"}
              </h3>
              {filteredDocs.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  className={`ws-index-item${isSelected("document", d.id) ? " is-active" : ""}`}
                  onClick={() => {
                    onSelect({ kind: "document", id: d.id });
                    onClose();
                  }}
                >
                  <span>{documentTitle(d, locale)}</span>
                  <small>P.{d.page || 1}</small>
                </button>
              ))}
            </section>
          )}

          {(filter === "all" || filter === "plan") && filteredPlans.length > 0 && (
            <section className="ws-index-group">
              <h3>
                <Layers size={13} />
                {zh ? "题集序列" : "Study Plan Sheets"}
              </h3>
              {filteredPlans.map((plan) => (
                <button
                  key={plan.id}
                  type="button"
                  className={`ws-index-item${isSelected("plan", plan.id) ? " is-active" : ""}`}
                  onClick={() => {
                    onSelect({ kind: "plan", id: plan.id });
                    onClose();
                  }}
                >
                  <span>{(locale !== "zh-CN" && plan.title_en) || plan.title}</span>
                  <small>{plan.items.length}</small>
                </button>
              ))}
            </section>
          )}

          {(filter === "all" || filter === "problem") && filteredTasks.length > 0 && (
            <section className="ws-index-group">
              <h3>
                <BookOpen size={13} />
                {zh ? "独立算子题目" : "Standalone Problems"}
              </h3>
              {filteredTasks.map((task) => (
                <button
                  key={task.id}
                  type="button"
                  className={`ws-index-item${isSelected("problem", task.id) ? " is-active" : ""}`}
                  onClick={() => {
                    onSelect({ kind: "problem", id: task.id });
                    onClose();
                  }}
                >
                  <span className="ws-index-task-label">
                    {task.progress.status === "solved" ? (
                      <Check size={13} className="text-success" />
                    ) : task.progress.status === "attempted" ? (
                      <Clock3 size={13} className="muted" />
                    ) : null}
                    <em>#{Number.isInteger(task.problem_number) ? String(task.problem_number).padStart(2, "0") : "—"}</em>
                    {problemTitle(task, locale)}
                  </span>
                  <small>{task.difficulty || "—"}</small>
                </button>
              ))}
            </section>
          )}
        </div>
      </aside>
    </div>
  );
}
