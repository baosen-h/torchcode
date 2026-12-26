"use client";

import { useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Check, ClipboardCheck, Copy, Layers, LoaderCircle, PencilLine, Search, Sparkles } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import {
  documentCategoryPath,
  documentTitle,
  type DocumentCategory,
  type DocumentOrganizationChange,
  type StoredDocument,
} from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";
import { ModelError } from "./model-error";
import { Modal } from "./ui";

type Preview = { changes: DocumentOrganizationChange[]; filenames_only: string[] };
type OrgMode = "edit" | "full";

export function DocumentOrganizationAgent({
  documents,
  categories = [],
  onClose,
  onApplied,
}: {
  documents: StoredDocument[];
  categories?: DocumentCategory[];
  onClose: () => void;
  onApplied: () => void;
}) {
  const { t, locale } = useLanguage();
  const uncategorizedIds = useMemo(
    () => documents.filter((d) => !d.category_id).map((d) => d.id),
    [documents],
  );
  const [step, setStep] = useState<1 | 2>(1);
  const [mode, setMode] = useState<OrgMode>("edit");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => {
    if (documents.length === 1) return new Set([documents[0].id]);
    if (uncategorizedIds.length > 0) return new Set(uncategorizedIds);
    return new Set(documents.map((d) => d.id));
  });
  const [docQuery, setDocQuery] = useState("");
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState<"prompt" | "parse" | "apply" | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [promptNote, setPromptNote] = useState("");
  const [rawJson, setRawJson] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [excluded, setExcluded] = useState(new Set<string>());

  const documentsById = useMemo(() => new Map(documents.map((entry) => [entry.id, entry])), [documents]);
  const categoriesById = useMemo(() => new Map(categories.map((cat) => [cat.id, cat])), [categories]);
  const activeDocumentIds = useMemo(
    () => (mode === "full" ? documents.map((d) => d.id) : documents.filter((d) => selectedIds.has(d.id)).map((d) => d.id)),
    [documents, mode, selectedIds],
  );
  const visibleDocs = useMemo(() => {
    const q = docQuery.trim().toLowerCase();
    const list = q
      ? documents.filter((doc) => {
          const title = documentTitle(doc, locale).toLowerCase();
          return title.includes(q) || doc.name.toLowerCase().includes(q);
        })
      : documents;
    return [...list].sort((a, b) => Number(selectedIds.has(b.id)) - Number(selectedIds.has(a.id)));
  }, [docQuery, documents, locale, selectedIds]);

  const accepted = preview?.changes.filter((change) => !excluded.has(change.id)) ?? [];

  function clearPreview() {
    setPreview(null);
    setExcluded(new Set());
  }

  function toggleDoc(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function copyWebAiPrompt(goToStep2: boolean) {
    if (busy || !activeDocumentIds.length) return;
    setBusy("prompt");
    setError(null);
    setPromptNote("");
    try {
      const result = await api<{ prompt: string; document_count: number }>("/documents/organization/prompt", {
        method: "POST",
        body: JSON.stringify({
          document_ids: activeDocumentIds,
          mode,
          instruction: instruction.trim(),
        }),
      });
      await navigator.clipboard.writeText(result.prompt);
      setCopiedPrompt(true);
      setPromptNote(
        mode === "edit"
          ? t("已复制 {0} 份文档的局部微调提示词，粘贴给任意 Web AI 后把返回的 JSON 贴到下方即可。", result.document_count)
          : t("已复制 {0} 份文档的全量整理提示词（支持两级分类），发给任意 Web AI 后把返回的 JSON 贴到下方即可。", result.document_count),
      );
      window.setTimeout(() => setCopiedPrompt(false), 3000);
      if (goToStep2) setStep(2);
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
      const targetIds = activeDocumentIds.length ? activeDocumentIds : documents.map((d) => d.id);
      const result = await api<Preview>("/documents/organization/parse", {
        method: "POST",
        body: JSON.stringify({
          document_ids: targetIds,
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
            {documents.length > 1 && (
              <div className="webai-edit-modes" role="radiogroup" aria-label={t("整理模式")}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={mode === "edit"}
                  className={`webai-edit-mode-card ${mode === "edit" ? "is-active" : ""}`}
                  onClick={() => setMode("edit")}
                >
                  <span className="webai-edit-mode-icon"><PencilLine size={16} /></span>
                  <span className="webai-edit-mode-copy">
                    <strong>{t("局部微调 / 增量编辑")}</strong>
                    <small>{t("只带勾选或未分类文档与你的微调要求，其余书架保持不动、更省 Token")}</small>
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
                    <strong>{t("全量整理书架")}</strong>
                    <small>{t("导出全部 {0} 份文档，统一重构双语标题与两级分类", documents.length)}</small>
                  </span>
                </button>
              </div>
            )}

            <label className="form-label">
              {t("本次微调要求（可选，如指定分类或只改分类不改标题）")}
              <input
                type="text"
                className="field"
                value={instruction}
                maxLength={500}
                placeholder={t("例如：把这几篇归到「机器学习 / CS336」，保持原中文标题不变…")}
                onChange={(event) => setInstruction(event.target.value)}
              />
            </label>

            {mode === "edit" && documents.length > 1 && (
              <div className="webai-edit-picker">
                <div className="webai-edit-picker-bar">
                  <span className="webai-edit-picker-title">
                    {t("勾选要调整的文档（已选 {0}/{1}）", activeDocumentIds.length, documents.length)}
                  </span>
                  <div className="webai-edit-picker-actions">
                    {uncategorizedIds.length > 0 && (
                      <button
                        type="button"
                        className="webai-edit-pill"
                        onClick={() => setSelectedIds(new Set(uncategorizedIds))}
                      >
                        {t("仅未分类 ({0})", uncategorizedIds.length)}
                      </button>
                    )}
                    <button
                      type="button"
                      className="webai-edit-pill"
                      onClick={() => setSelectedIds(new Set(documents.map((d) => d.id)))}
                    >
                      {t("全选")}
                    </button>
                    <button
                      type="button"
                      className="webai-edit-pill"
                      onClick={() => setSelectedIds(new Set())}
                    >
                      {t("清空")}
                    </button>
                  </div>
                </div>
                {documents.length > 5 && (
                  <label className="search-field webai-edit-search">
                    <Search size={13} aria-hidden="true" />
                    <input
                      type="search"
                      value={docQuery}
                      placeholder={t("筛选文档名称…")}
                      onChange={(event) => setDocQuery(event.target.value)}
                    />
                  </label>
                )}
                <div className="webai-edit-list">
                  {visibleDocs.map((doc) => {
                    const checked = selectedIds.has(doc.id);
                    const cat = doc.category_id ? categoriesById.get(doc.category_id) : null;
                    const catPath = documentCategoryPath(cat, categoriesById, locale);
                    return (
                      <label key={doc.id} className={`webai-edit-row ${checked ? "is-checked" : ""}`}>
                        <input type="checkbox" checked={checked} onChange={() => toggleDoc(doc.id)} />
                        <span className="webai-edit-row-main">
                          <strong>{documentTitle(doc, locale)}</strong>
                          <small>{doc.name}</small>
                        </span>
                        <span className={`webai-edit-cat-chip ${catPath ? "" : "is-empty"}`}>
                          {catPath || t("未分类")}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {step === 2 && (
          <div className="form-stack">
            {promptNote && (
              <p className="project-notice" role="status">
                <Check size={14} style={{ display: "inline", verticalAlign: "-2px", marginRight: 6 }} />
                {promptNote}
              </p>
            )}

            <div className="doc-org-step">
              <label className="form-label">
                {t("粘贴 Web AI 返回的 JSON（支持自动剥离 ```json 代码块）")}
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

            {preview && (
              <section className="document-organization-preview" aria-label={t("文档整理建议")}>
                {preview.changes.length < activeDocumentIds.length && (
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
        )}

        <ModelError error={error} />
      </div>

      <div className="modal-actions">
        {step === 1 ? (
          <>
            <button type="button" className="button" onClick={onClose} disabled={!!busy}>
              {t("取消")}
            </button>
            <button
              type="button"
              className="button button-primary"
              disabled={!!busy || !activeDocumentIds.length}
              onClick={() => void copyWebAiPrompt(true)}
            >
              {copiedPrompt ? <ClipboardCheck size={15} /> : <Copy size={15} />}
              {busy === "prompt"
                ? t("正在准备提示词…")
                : t("复制 {0} 份提示词并去第 2 步", activeDocumentIds.length)}
              <ArrowRight size={14} />
            </button>
          </>
        ) : (
          <>
            <button type="button" className="button" onClick={() => setStep(1)} disabled={!!busy}>
              <ArrowLeft size={14} />
              {t("返回第 1 步")}
            </button>
            <button
              type="button"
              className="button button-primary"
              onClick={() => void apply()}
              disabled={!!busy || !accepted.length}
            >
              {busy === "apply" ? t("处理中…") : t("应用 {0} 份建议", accepted.length)}
            </button>
          </>
        )}
      </div>
    </Modal>
  );
}
