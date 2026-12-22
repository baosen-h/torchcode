"use client";

import { useState } from "react";
import { Check, ClipboardCheck, Copy, LoaderCircle, Sparkles } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { type DocumentOrganizationChange, type StoredDocument } from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";
import { ModelError } from "./model-error";
import { Modal } from "./ui";

type Preview = { changes: DocumentOrganizationChange[]; filenames_only: string[] };

export function DocumentOrganizationAgent({
  documents,
  onClose,
  onApplied,
}: {
  documents: StoredDocument[];
  onClose: () => void;
  onApplied: () => void;
}) {
  const { t, locale } = useLanguage();
  const [busy, setBusy] = useState<"prompt" | "parse" | "apply" | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [promptNote, setPromptNote] = useState("");
  const [rawJson, setRawJson] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [excluded, setExcluded] = useState(new Set<string>());

  const documentsById = new Map(documents.map((entry) => [entry.id, entry]));
  const accepted = preview?.changes.filter((change) => !excluded.has(change.id)) ?? [];

  function clearPreview() {
    setPreview(null);
    setExcluded(new Set());
  }

  async function copyWebAiPrompt() {
    if (busy || !documents.length) return;
    setBusy("prompt");
    setError(null);
    setPromptNote("");
    try {
      const result = await api<{ prompt: string; document_count: number }>("/documents/organization/prompt", {
        method: "POST",
        body: JSON.stringify({ document_ids: documents.map((doc) => doc.id) }),
      });
      await navigator.clipboard.writeText(result.prompt);
      setCopiedPrompt(true);
      setPromptNote(t("已复制 {0} 份文档的整理提示词（支持两级分类），发给任意 Web AI 后把返回的 JSON 贴到下方即可。", result.document_count));
      window.setTimeout(() => setCopiedPrompt(false), 3000);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(null);
    }
  }

  async function parseWebAiJson() {
    if (!rawJson.trim() || busy) return;
    setBusy("parse");
    setError(null);
    clearPreview();
    try {
      const result = await api<Preview>("/documents/organization/parse", {
        method: "POST",
        body: JSON.stringify({
          document_ids: documents.map((doc) => doc.id),
          raw_text: rawJson,
        }),
      });
      setPreview(result);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(null);
    }
  }

  async function apply() {
    if (!accepted.length || busy) return;
    setError(null);
    setBusy("apply");
    try {
      await api("/documents/organization/apply", {
        method: "POST",
        body: JSON.stringify({ changes: accepted }),
      });
      onApplied();
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(null);
    }
  }

  function formatCategoryLine(change: DocumentOrganizationChange): string {
    const zhPath = change.parent_category_zh ? `${change.parent_category_zh} / ${change.category_zh}` : change.category_zh;
    const enPath = change.parent_category_en ? `${change.parent_category_en} / ${change.category_en}` : change.category_en;
    return zhPath === enPath ? zhPath : `${zhPath}  (${enPath})`;
  }

  return (
    <Modal
      title={t(documents.length === 1 ? "AI 整理这份文档" : "AI 整理书架分类与标题")}
      onClose={onClose}
      isBusy={!!busy}
      wide
    >
      <div className="form-stack">
        <div className="form-stack">
          <div className="doc-org-step">
            <span className="doc-org-step-title">{t("第 1 步：复制提示词发给任意 Web AI（自动支持两级分类，如：机器学习 / CS336）")}</span>
            <div className="doc-org-step-actions">
              <button
                type="button"
                className="button button-primary"
                disabled={!!busy}
                onClick={() => void copyWebAiPrompt()}
              >
                {copiedPrompt ? <ClipboardCheck size={15} /> : <Copy size={15} />}
                {busy === "prompt"
                  ? t("正在准备提示词…")
                  : copiedPrompt
                    ? t("已复制给 Web AI")
                    : t("复制 {0} 份文档整理提示词", documents.length)}
              </button>
            </div>
            {promptNote && (
              <p className="project-notice" role="status">
                <Check size={14} style={{ display: "inline", verticalAlign: "-2px", marginRight: 6 }} />
                {promptNote}
              </p>
            )}
          </div>

          <div className="doc-org-step">
            <label className="form-label">
              {t("第 2 步：粘贴 Web AI 返回的 JSON")}
              <textarea
                className="field project-json-input"
                rows={7}
                value={rawJson}
                placeholder={'{\n  "changes": [\n    {\n      "id": "document_...",\n      "title_zh": "CS336 作业 1：语言模型基础",\n      "title_en": "CS336 Assignment 1: Basics",\n      "parent_category_zh": "机器学习",\n      "parent_category_en": "Machine Learning",\n      "category_zh": "CS336",\n      "category_en": "CS336"\n    }\n  ]\n}'}
                onChange={(event) => {
                  setRawJson(event.target.value);
                  clearPreview();
                }}
              />
            </label>
            <div>
              <button
                type="button"
                className="button"
                disabled={!!busy || !rawJson.trim()}
                onClick={() => void parseWebAiJson()}
              >
                {busy === "parse" ? <LoaderCircle size={15} className="agent-spinner" /> : <Sparkles size={15} />}
                {busy === "parse" ? t("正在解析…") : t("解析预览两级分类")}
              </button>
            </div>
          </div>
        </div>

        <ModelError error={error} />

        {preview && (
          <section className="document-organization-preview" aria-label={t("文档整理建议")}>
            {preview.changes.length < documents.length && (
              <p role="status">{t("已匹配 {0} 份文档建议。", preview.changes.length)}</p>
            )}
            {preview.changes.map((change) => {
              const title = locale === "en" ? change.title_en : change.title_zh;
              const translatedTitle = locale === "en" ? change.title_zh : change.title_en;
              return (
                <label className="document-suggestion" key={change.id}>
                  <input
                    type="checkbox"
                    checked={!excluded.has(change.id)}
                    disabled={!!busy}
                    onChange={(event) => {
                      const next = new Set(excluded);
                      if (event.target.checked) next.delete(change.id);
                      else next.add(change.id);
                      setExcluded(next);
                    }}
                  />
                  <span>
                    <strong>{title}</strong>
                    <span>{translatedTitle}</span>
                    <small>{documentsById.get(change.id)?.name}</small>
                    <small className="doc-org-cat-preview">{formatCategoryLine(change)}</small>
                    {preview.filenames_only.includes(change.id) && <small>{t("根据文件名推断")}</small>}
                  </span>
                </label>
              );
            })}
          </section>
        )}
      </div>

      <div className="modal-actions">
        <button type="button" className="button" onClick={onClose} disabled={!!busy}>
          {t("关闭")}
        </button>
        <button
          type="button"
          className="button button-primary"
          onClick={() => void apply()}
          disabled={!!busy || !accepted.length}
        >
          {busy === "apply" ? t("处理中…") : t("应用 {0} 份建议", accepted.length)}
        </button>
      </div>
    </Modal>
  );
}
