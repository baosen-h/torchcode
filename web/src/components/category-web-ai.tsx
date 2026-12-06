"use client";

import { type ChangeEvent, useRef, useState } from "react";
import { Check, Copy, Download, FileUp, Sparkles } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import { ErrorNotice, Modal } from "./ui";

const CATEGORY_GUIDE_PATH = "/problem-import/category-plan.md";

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

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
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
  const { t } = useLanguage();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [jsonText, setJsonText] = useState("");
  const [preview, setPreview] = useState<CategoryPlanPreview | null>(null);
  const [statusNote, setStatusNote] = useState("");
  const [error, setError] = useState("");
  const [isBusy, setIsBusy] = useState(false);

  async function copyPromptWithExport() {
    setIsBusy(true);
    setError("");
    setStatusNote("");
    try {
      const [guideResp, snapshot] = await Promise.all([
        fetch(CATEGORY_GUIDE_PATH),
        api("/categories/export"),
      ]);
      if (!guideResp.ok) throw new Error(t("无法读取分类整理指南。"));
      const guideText = await guideResp.text();
      const combined = `${guideText.trim()}\n\n## 当前分类与题目数据\n\n\`\`\`json\n${JSON.stringify(snapshot)}\n\`\`\``;
      await navigator.clipboard.writeText(combined);
      setStatusNote(t("已复制「提示词 + 当前分类数据」，直接粘贴到任意 Web AI 即可。"));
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
      const snapshot = await api("/categories/export");
      downloadJsonFile(snapshot, `torchcode-categories-${new Date().toISOString().slice(0, 10)}.json`);
      setStatusNote(t("已导出当前分类与题目清单 JSON。"));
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
      const parsed = JSON.parse(stripCodeFences(sourceText));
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
      const parsed = JSON.parse(stripCodeFences(jsonText));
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

  return <Modal title={t("Web AI 导出与导入分类方案")} onClose={onClose} isBusy={isBusy} wide>
    <div className="backup-dialog-body">
      <div className="category-webai-step">
        <span className="category-webai-step-title">{t("1. 导出当前分类并交给 Web AI")}</span>
        <div className="problem-import-links">
          <button type="button" className="button button-small button-primary" disabled={isBusy} onClick={() => void copyPromptWithExport()}>
            <Sparkles size={14} />{t("一键复制提示词 + 分类数据")}
          </button>
          <button type="button" className="button button-small" disabled={isBusy} onClick={() => void downloadCategoriesJson()}>
            <Download size={14} />{t("下载分类 JSON")}
          </button>
          <button type="button" className="button button-small" disabled={isBusy} onClick={() => void copyPromptOnly()}>
            <Copy size={14} />{t("仅复制提示词")}
          </button>
        </div>
        {statusNote && <p className="category-webai-note"><Check size={14} />{statusNote}</p>}
      </div>

      <div className="category-webai-step">
        <div className="backup-selection-bar">
          <span className="category-webai-step-title">{t("2. 粘贴或上传 Web AI 返回的 JSON 方案")}</span>
          <div>
            <input ref={fileInputRef} type="file" accept=".json,application/json" className="visually-hidden" onChange={(event) => void selectPlanFile(event)} />
            <button type="button" className="text-button" disabled={isBusy} onClick={() => fileInputRef.current?.click()}>
              <FileUp size={14} />{t("选择 JSON 文件")}
            </button>
          </div>
        </div>
        <textarea
          className="field category-webai-textarea"
          rows={6}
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

      <ErrorNotice message={error} />
    </div>
    <div className="modal-actions">
      <button type="button" className="button" disabled={isBusy} onClick={onClose}>{t("取消")}</button>
      <button type="button" className="button" disabled={isBusy || !jsonText.trim()} onClick={() => void runPreview()}>
        {isBusy && !preview ? t("校验中…") : t("预览方案")}
      </button>
      <button type="button" className="button button-primary" disabled={isBusy || !preview} onClick={() => void applyPlan()}>
        {isBusy && preview ? t("应用中…") : t("确认应用方案")}
      </button>
    </div>
  </Modal>;
}
