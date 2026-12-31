"use client";

import "@/app/library-modals.css";
import { type ChangeEvent, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Copy, Download, FileUp, Layers, PencilLine, Sparkles } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { categoryKind } from "@/lib/categories";
import { useLanguage } from "@/lib/i18n";
import { useLibrary } from "./library-provider";
import { ErrorNotice, Modal } from "./ui";

const CATEGORY_GUIDE_PATH = "/problem-import/category-plan.md";

type CategoryExportSnapshot = {
  format?: string;
  categories: { id: string; name?: string; name_zh?: string; name_en?: string; kind?: string; parent_id?: string | null; count?: number }[];
  tasks: { id: string; title?: string; title_en?: string; summary?: string; category_ids?: string[] }[];
};

export type CategoryPlanPreview = {
  applied: boolean;
  before_count: number;
  after_count: number;
  created_domains?: { id: string; ref: string; name_zh: string; name_en: string; kind: "domain" | "track" }[];
  created_topics?: { id: string; ref: string; name_zh: string; name_en: string; parent_id: string | null; parent_name: string | null }[];
  merges: { from_id: string; from_name: string; into_id: string; into_name: string; moved_tasks: number }[];
  renames: { id: string; old_name: string; name_zh: string; name_en: string }[];
  hierarchy_changes?: { id: string; name: string; kind: "domain" | "topic" | "track"; parent_id: string | null; parent_name: string | null }[];
  deleted_empty: { id: string; name: string }[];
  reordered: boolean;
  reassigned: number;
  tagged_tasks?: number;
};

type PlanMode = "edit" | "full";
type EditScope = "structure_only" | "uncategorized" | "by_category" | "recent";

function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*\n([\s\S]*?)```/i);
  if (fenced?.[1]?.trim()) return fenced[1].trim();
  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  if (first !== -1 && last > first) return trimmed.slice(first, last + 1);
  return trimmed;
}

function downloadJsonFile(data: unknown, fileName: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function CategoryWebAiModal({
  onClose,
  onApplied,
}: {
  onClose: () => void;
  onApplied: (result: CategoryPlanPreview) => Promise<void>;
}) {
  const { t, categoryLabel } = useLanguage();
  const { categories, tasks } = useLibrary();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const uncategorizedCount = useMemo(
    () => tasks.filter((task) => !task.category_ids?.length).length,
    [tasks],
  );

  const [step, setStep] = useState<1 | 2>(1);
  const [mode, setMode] = useState<PlanMode>("edit");
  const [editScope, setEditScope] = useState<EditScope>(() =>
    uncategorizedCount > 0 ? "uncategorized" : "structure_only",
  );
  const [pickedCategoryIds, setPickedCategoryIds] = useState<Set<string>>(() => new Set());
  const [instruction, setInstruction] = useState("");
  const [jsonText, setJsonText] = useState("");
  const [preview, setPreview] = useState<CategoryPlanPreview | null>(null);
  const [statusNote, setStatusNote] = useState("");
  const [error, setError] = useState("");
  const [isBusy, setIsBusy] = useState(false);

  const scopedTaskCount = useMemo(() => {
    if (mode === "full") return tasks.length;
    if (editScope === "structure_only") return 0;
    if (editScope === "uncategorized") return uncategorizedCount;
    if (editScope === "recent") return Math.min(20, tasks.length);
    if (!pickedCategoryIds.size) return 0;
    return tasks.filter((task) => (task.category_ids || []).some((id) => pickedCategoryIds.has(id))).length;
  }, [editScope, mode, pickedCategoryIds, tasks, uncategorizedCount]);

  function toggleCategoryPick(catId: string) {
    setPickedCategoryIds((prev) => {
      const next = new Set(prev);
      if (next.has(catId)) next.delete(catId);
      else next.add(catId);
      return next;
    });
  }

  function buildFilteredSnapshot(snapshot: CategoryExportSnapshot): CategoryExportSnapshot {
    if (mode === "full") return snapshot;
    const allTasks = snapshot.tasks || [];
    let filteredTasks = allTasks;
    if (editScope === "structure_only") {
      filteredTasks = [];
    } else if (editScope === "uncategorized") {
      filteredTasks = allTasks.filter((item) => !item.category_ids?.length);
    } else if (editScope === "recent") {
      filteredTasks = allTasks.slice(-20);
    } else if (editScope === "by_category") {
      filteredTasks = pickedCategoryIds.size
        ? allTasks.filter((item) => (item.category_ids || []).some((id) => pickedCategoryIds.has(id)))
        : [];
    }
    return { ...snapshot, tasks: filteredTasks };
  }

  async function copyPromptWithExport(goToStep2: boolean) {
    setIsBusy(true);
    setError("");
    setStatusNote("");
    try {
      const [guideResp, rawSnapshot] = await Promise.all([
        fetch(CATEGORY_GUIDE_PATH),
        api<CategoryExportSnapshot>("/categories/export"),
      ]);
      if (!guideResp.ok) throw new Error(t("无法读取分类整理指南。"));
      const guideText = (await guideResp.text()).trim();
      const snapshot = buildFilteredSnapshot(rawSnapshot);
      const cleanNote = instruction.trim();

      const editPreamble = mode === "edit"
        ? [
            "## Incremental Editing",
            "- Use the complete `categories` tree below to look up IDs. The `tasks` array contains only the selected scope. Only edit categories and tasks needed for the requested change.",
            "- Include only the operations you need, such as `merges`, `renames`, `create_domains`, `create_topics`, `set_hierarchy`, `add_tags`, `delete_empty`, and `order`. Omit unused arrays or leave them empty.",
            ...(cleanNote ? ["", "### Requested Changes", cleanNote] : []),
            "",
          ].join("\n")
        : cleanNote
          ? ["## Additional Instructions", cleanNote, ""].join("\n")
          : "";

      const combined = `${guideText}\n\n${editPreamble}## Current Data (${snapshot.categories.length} categories, ${snapshot.tasks.length} tasks in scope)\n\n\`\`\`json\n${JSON.stringify(snapshot)}\n\`\`\``;
      await navigator.clipboard.writeText(combined);
      setStatusNote(
        mode === "edit"
          ? t("已复制局部微调提示词（{0} 个分类 · {1} 道范围题），粘贴给 Web AI 后把返回的 JSON 贴回下方即可。", snapshot.categories.length, snapshot.tasks.length)
          : t("已复制全量整理提示词（{0} 个分类 · {1} 道题），直接粘贴到任意 Web AI 即可。", snapshot.categories.length, snapshot.tasks.length),
      );
      if (goToStep2) setStep(2);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setIsBusy(false);
    }
  }

  async function copyPromptOnly() {
    setError("");
    setStatusNote("");
    try {
      const resp = await fetch(CATEGORY_GUIDE_PATH);
      if (!resp.ok) throw new Error(t("无法读取分类整理指南。"));
      await navigator.clipboard.writeText(await resp.text());
      setStatusNote(t("已复制分类整理提示词。"));
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  async function downloadCategoriesJson() {
    setIsBusy(true);
    setError("");
    setStatusNote("");
    try {
      const rawSnapshot = await api<CategoryExportSnapshot>("/categories/export");
      const snapshot = buildFilteredSnapshot(rawSnapshot);
      downloadJsonFile(snapshot, `torchcode-categories-${mode}-${new Date().toISOString().slice(0, 10)}.json`);
      setStatusNote(t("已导出当前范围内的分类与题目 JSON（{0} 道题）。", snapshot.tasks.length));
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setIsBusy(false);
    }
  }

  async function selectPlanFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError("");
    try {
      const text = await file.text();
      setJsonText(text);
      await runPreview(text);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  async function runPreview(sourceText = jsonText) {
    setIsBusy(true);
    setError("");
    setPreview(null);
    try {
      const parsed = JSON.parse(extractJsonText(sourceText));
      const report = await api<CategoryPlanPreview>("/categories/plan?apply=false", {
        method: "POST",
        body: JSON.stringify(parsed),
      });
      setPreview(report);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setIsBusy(false);
    }
  }

  async function applyPlan() {
    setIsBusy(true);
    setError("");
    try {
      const parsed = JSON.parse(extractJsonText(jsonText));
      const report = await api<CategoryPlanPreview>("/categories/plan?apply=true", {
        method: "POST",
        body: JSON.stringify(parsed),
      });
      await onApplied(report);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setIsBusy(false);
    }
  }

  return <Modal title={t("Web AI 分类整理与局部微调")} onClose={onClose} isBusy={isBusy} wide>
    <div className="backup-dialog-body">
      <div className="webai-edit-steps" role="tablist" aria-label={t("整理步骤")}>
        <button
          type="button"
          role="tab"
          aria-selected={step === 1}
          className={`webai-edit-step-tab ${step === 1 ? "is-active" : ""}`}
          onClick={() => setStep(1)}
        >
          <span className="webai-edit-step-num">1</span>
          <span>{t("配置微调范围并复制提示词")}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={step === 2}
          className={`webai-edit-step-tab ${step === 2 ? "is-active" : ""}`}
          onClick={() => setStep(2)}
        >
          <span className="webai-edit-step-num">2</span>
          <span>{t("粘贴 JSON 预览并应用")}</span>
        </button>
      </div>

      {step === 1 && (
        <div className="form-stack">
          <div className="webai-edit-modes" role="radiogroup" aria-label={t("分类整理模式")}>
            <button
              type="button"
              role="radio"
              aria-checked={mode === "edit"}
              className={`webai-edit-mode-card ${mode === "edit" ? "is-active" : ""}`}
              onClick={() => setMode("edit")}
            >
              <span className="webai-edit-mode-icon"><PencilLine size={16} /></span>
              <span className="webai-edit-mode-copy">
                <strong>{t("局部微调 / 增量编辑（省 Token）")}</strong>
                <small>{t("只带完整分类树 + 指定范围题目与你的修改要求，不误动其余分类")}</small>
              </span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={mode === "full"}
              className={`webai-edit-mode-card ${mode === "full" ? "is-active" : ""}`}
              onClick={() => setMode("full")}
            >
              <span className="webai-edit-mode-icon"><Layers size={16} /></span>
              <span className="webai-edit-mode-copy">
                <strong>{t("全量整理全部题库")}</strong>
                <small>{t("导出全部 {0} 个分类与 {1} 道题，通盘重建两级结构", categories.length, tasks.length)}</small>
              </span>
            </button>
          </div>

          <label className="form-label">
            {t("本次微调要求（可选，直接告诉 Web AI 你想怎么改）")}
            <input
              type="text"
              className="field"
              value={instruction}
              maxLength={500}
              placeholder={t("例如：合并重复的量化分类、给未分类新题补二级子类、调整大类排序…")}
              onChange={(event) => setInstruction(event.target.value)}
            />
          </label>

          {mode === "edit" && (
            <div className="webai-edit-picker">
              <div className="webai-edit-picker-bar">
                <span className="webai-edit-picker-title">
                  {t("附带题目范围（当前将带入 {0} 道题 + {1} 个分类）", scopedTaskCount, categories.length)}
                </span>
              </div>
              <div className="webai-edit-scope-pills" role="radiogroup" aria-label={t("题目附带范围")}>
                <button
                  type="button"
                  className={`webai-edit-scope-btn ${editScope === "structure_only" ? "is-active" : ""}`}
                  onClick={() => setEditScope("structure_only")}
                >
                  {t("仅分类结构（0 题）")}
                </button>
                <button
                  type="button"
                  className={`webai-edit-scope-btn ${editScope === "uncategorized" ? "is-active" : ""}`}
                  onClick={() => setEditScope("uncategorized")}
                >
                  {t("仅未分类（{0} 题）", uncategorizedCount)}
                </button>
                <button
                  type="button"
                  className={`webai-edit-scope-btn ${editScope === "recent" ? "is-active" : ""}`}
                  onClick={() => setEditScope("recent")}
                >
                  {t("最近 20 题")}
                </button>
                <button
                  type="button"
                  className={`webai-edit-scope-btn ${editScope === "by_category" ? "is-active" : ""}`}
                  onClick={() => setEditScope("by_category")}
                >
                  {t("按分类勾选")}
                </button>
              </div>

              {editScope === "by_category" && (
                <div className="webai-edit-chip-grid">
                  {categories.map((cat) => {
                    const active = pickedCategoryIds.has(cat.id);
                    const isTopic = categoryKind(cat) === "topic";
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        className={`webai-edit-cat-toggle ${active ? "is-active" : ""}`}
                        onClick={() => toggleCategoryPick(cat.id)}
                      >
                        {isTopic ? `# ${categoryLabel(cat)}` : categoryLabel(cat)}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="problem-import-links">
            <button type="button" className="button button-small" disabled={isBusy} onClick={() => void downloadCategoriesJson()}>
              <Download size={14} />{t("下载范围 JSON")}
            </button>
            <button type="button" className="button button-small" disabled={isBusy} onClick={() => void copyPromptOnly()}>
              <Copy size={14} />{t("仅复制提示词规范")}
            </button>
          </div>
          {statusNote && <p className="category-webai-note"><Check size={14} />{statusNote}</p>}
        </div>
      )}

      {step === 2 && (
        <div className="form-stack">
          {statusNote && <p className="category-webai-note"><Check size={14} />{statusNote}</p>}

          <div className="category-webai-step">
            <div className="backup-selection-bar">
              <span className="category-webai-step-title">{t("粘贴或上传 Web AI 返回的 JSON 方案")}</span>
              <div>
                <input ref={fileInputRef} type="file" accept=".json,application/json" className="visually-hidden" onChange={(event) => void selectPlanFile(event)} />
                <button type="button" className="text-button" disabled={isBusy} onClick={() => fileInputRef.current?.click()}>
                  <FileUp size={14} />{t("选择 JSON 文件")}
                </button>
              </div>
            </div>
            <textarea
              className="field category-webai-textarea"
              rows={7}
              value={jsonText}
              disabled={isBusy}
              placeholder='{"format": "torchcode-category-plan", "version": 1, "merges": [...], "renames": [...], "delete_empty": [...], "order": [...]}'
              onChange={(event) => {
                setJsonText(event.target.value);
                setPreview(null);
              }}
            />
          </div>

          {preview && <section className="problem-import-preview" aria-label={t("分类方案预览")}>
            <div className="backup-summary-stats">
              <span><strong>{preview.before_count} → {preview.after_count}</strong> {t("个分类")}</span>
              {(preview.created_domains?.length ?? 0) > 0 && <span><strong>{preview.created_domains?.length}</strong> {t("项新建大类")}</span>}
              {(preview.created_topics?.length ?? 0) > 0 && <span><strong>{preview.created_topics?.length}</strong> {t("项新建子类")}</span>}
              {(preview.hierarchy_changes?.length ?? 0) > 0 && <span><strong>{preview.hierarchy_changes?.length}</strong> {t("项层级归属")}</span>}
              <span><strong>{preview.merges.length}</strong> {t("项合并")}</span>
              <span><strong>{preview.renames.length}</strong> {t("项改名")}</span>
              <span><strong>{preview.deleted_empty.length}</strong> {t("项删空类")}</span>
              {(preview.tagged_tasks ?? 0) > 0 && <span><strong>{preview.tagged_tasks}</strong> {t("题补充子类")}</span>}
              {preview.reassigned > 0 && <span><strong>{preview.reassigned}</strong> {t("题重分配")}</span>}
            </div>
            {((preview.created_domains?.length ?? 0) > 0 || (preview.created_topics?.length ?? 0) > 0 || (preview.hierarchy_changes?.length ?? 0) > 0 || preview.merges.length > 0 || preview.renames.length > 0 || preview.deleted_empty.length > 0) && (
              <ol className="problem-import-list">
                {(preview.created_domains ?? []).map((item) => (
                  <li key={`c-${item.ref}`}>
                    <span><strong>{item.name_zh}</strong>{item.name_en ? ` (${item.name_en})` : ""}</span>
                    <span className="backup-status-pill is-new">{item.kind === "track" ? t("新建来源专栏") : t("新建一级领域")}</span>
                  </li>
                ))}
                {(preview.created_topics ?? []).map((item) => (
                  <li key={`ct-${item.ref}`}>
                    <span><strong># {item.name_zh}</strong>{item.parent_name ? ` → ${item.parent_name}` : ""}</span>
                    <span className="backup-status-pill is-new">{t("新建二级子类")}</span>
                  </li>
                ))}
                {(preview.hierarchy_changes ?? []).map((item) => (
                  <li key={`h-${item.id}`}>
                    <span><strong>{item.name}</strong>{item.parent_name ? ` → ${item.parent_name}` : ""}</span>
                    <span className="backup-status-pill is-new">
                      {item.kind === "topic" ? t("二级子类") : item.kind === "track" ? t("来源专栏") : t("一级领域")}
                    </span>
                  </li>
                ))}
                {preview.merges.map((merge) => (
                  <li key={`m-${merge.from_id}`}>
                    <span><strong>{merge.from_name}</strong> → <strong>{merge.into_name}</strong></span>
                    <span className="backup-status-pill is-replace">{t("合并 · 迁移 {0} 题", merge.moved_tasks)}</span>
                  </li>
                ))}
                {preview.renames.map((rename) => (
                  <li key={`r-${rename.id}`}>
                    <span>{rename.old_name} → <strong>{rename.name_zh}</strong>{rename.name_en ? ` (${rename.name_en})` : ""}</span>
                    <span className="backup-status-pill is-new">{t("改名")}</span>
                  </li>
                ))}
                {preview.deleted_empty.map((item) => (
                  <li key={`d-${item.id}`}>
                    <span>{item.name}</span>
                    <span className="backup-status-pill is-skip">{t("删除空分类")}</span>
                  </li>
                ))}
              </ol>
            )}
          </section>}
        </div>
      )}

      <ErrorNotice message={error} />
    </div>
    <div className="modal-actions">
      {step === 1 ? (
        <>
          <button type="button" className="button" disabled={isBusy} onClick={onClose}>{t("取消")}</button>
          <button
            type="button"
            className="button button-primary"
            disabled={isBusy}
            onClick={() => void copyPromptWithExport(true)}
          >
            <Sparkles size={14} />
            {t("复制提示词并去第 2 步")}
            <ArrowRight size={14} />
          </button>
        </>
      ) : (
        <>
          <button type="button" className="button" disabled={isBusy} onClick={() => setStep(1)}>
            <ArrowLeft size={14} />{t("返回第 1 步")}
          </button>
          <button type="button" className="button" disabled={isBusy || !jsonText.trim()} onClick={() => void runPreview()}>
            {isBusy && !preview ? t("校验中…") : t("预览方案")}
          </button>
          <button type="button" className="button button-primary" disabled={isBusy || !preview} onClick={() => void applyPlan()}>
            {isBusy && preview ? t("应用中…") : t("确认应用方案")}
          </button>
        </>
      )}
    </div>
  </Modal>;
}
