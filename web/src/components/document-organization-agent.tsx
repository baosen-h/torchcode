"use client";

import { useEffect, useState } from "react";
import { Check, ClipboardCheck, Copy, LoaderCircle, Sparkles } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { type DocumentOrganizationChange, type StoredDocument } from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";
import { ModelError } from "./model-error";
import { Modal } from "./ui";

type Connection = { provider: "deepseek" | "newapi"; models: string[] };
type Preview = { changes: DocumentOrganizationChange[]; filenames_only: string[] };
type OrganizeTab = "webai" | "api";

const agentPath = "/problem-agent";
const batchSize = 8;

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
  const [mode, setMode] = useState<OrganizeTab>("webai");
  const [connections, setConnections] = useState<Connection[] | null>(null);
  const [provider, setProvider] = useState("");
  const [model, setModel] = useState("");
  const [busy, setBusy] = useState<"prompt" | "parse" | "preview" | "apply" | null>(null);
  const [processed, setProcessed] = useState(0);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [promptNote, setPromptNote] = useState("");
  const [rawJson, setRawJson] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [excluded, setExcluded] = useState(new Set<string>());

  const connection = connections?.find((entry) => entry.provider === provider) ?? connections?.[0];
  const selectedModel = connection?.models.includes(model) ? model : connection?.models[0];
  const documentsById = new Map(documents.map((entry) => [entry.id, entry]));
  const accepted = preview?.changes.filter((change) => !excluded.has(change.id)) ?? [];

  useEffect(() => {
    if (mode !== "api" || connections !== null) return;
    const controller = new AbortController();
    void api<Connection[]>(agentPath + "/connections", { signal: controller.signal })
      .then((result) => setConnections(result.filter((entry) => entry.models.length > 0)))
      .catch((failure) => {
        if (!controller.signal.aborted) setError(failure);
      });
    return () => controller.abort();
  }, [mode, connections]);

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

  async function analyzeViaApi() {
    if (!connection || !selectedModel || busy) return;
    const isResuming = preview && preview.changes.length < documents.length;
    const changes = isResuming ? [...preview.changes] : [];
    const filenamesOnly = isResuming ? [...preview.filenames_only] : [];
    const proposed = new Map<string, [string, string]>(
      changes.map((item) => [item.category_en.toLowerCase(), [item.category_zh, item.category_en]]),
    );
    if (!isResuming) clearPreview();
    setProcessed(changes.length);
    setBusy("preview");
    setError(null);
    try {
      for (let start = changes.length; start < documents.length; start += batchSize) {
        const ids = documents.slice(start, start + batchSize).map((entry) => entry.id);
        const result = await api<Preview>(agentPath + "/documents/preview", {
          method: "POST",
          body: JSON.stringify({
            provider: connection.provider,
            model: selectedModel,
            document_ids: ids,
            suggested_categories: Array.from(proposed.values()).slice(-80),
          }),
        });
        changes.push(...result.changes);
        filenamesOnly.push(...result.filenames_only);
        for (const change of result.changes) {
          proposed.set(change.category_en.toLowerCase(), [change.category_zh, change.category_en]);
        }
        setProcessed(start + ids.length);
      }
      setPreview({ changes, filenames_only: filenamesOnly });
    } catch (failure) {
      if (changes.length) setPreview({ changes, filenames_only: filenamesOnly });
      setError(failure);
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
        <div className="project-step-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "webai"}
            className={`project-step-tab ${mode === "webai" ? "is-active" : ""}`}
            onClick={() => {
              setMode("webai");
              setError(null);
            }}
          >
            <Copy size={14} />
            {t("Web AI 复制提示词（推荐）")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "api"}
            className={`project-step-tab ${mode === "api" ? "is-active" : ""}`}
            onClick={() => {
              setMode("api");
              setError(null);
            }}
          >
            <Sparkles size={14} />
            {t("直连 API 自动整理")}
          </button>
        </div>

        {mode === "webai" ? (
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
        ) : (
          <div className="form-stack">
            <p className="muted">{t("生成建议会将文件名和少量可提取的文字发送给所选模型。先预览，再选择要应用的建议。")}</p>
            {!connections && !error && <p role="status">{t("加载中…")}</p>}
            {connections?.length === 0 && <p>{t("请先在出题助手连接模型并刷新列表，或切换到上方「Web AI 复制提示词」免 Key 使用。")}</p>}
            {connection && (
              <fieldset className="form-stack" disabled={!!busy}>
                <div className="category-cleanup-fields">
                  <label className="form-label">
                    {t("模型服务商")}
                    <select
                      className="field"
                      value={connection.provider}
                      onChange={(event) => {
                        setProvider(event.target.value);
                        setModel("");
                        clearPreview();
                      }}
                    >
                      {connections?.map((entry) => (
                        <option key={entry.provider} value={entry.provider}>
                          {entry.provider === "deepseek" ? "DeepSeek" : "NewAPI"}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="form-label">
                    {t("模型名")}
                    <select
                      className="field"
                      value={selectedModel}
                      onChange={(event) => {
                        setModel(event.target.value);
                        clearPreview();
                      }}
                    >
                      {connection.models.map((entry) => (
                        <option key={entry}>{entry}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <button type="button" className="button" onClick={() => void analyzeViaApi()}>
                  {busy === "preview" ? <LoaderCircle size={16} className="agent-spinner" /> : <Sparkles size={16} />}
                  {busy === "preview" ? t("正在整理文档 {0}/{1}…", processed, documents.length) : t("生成名称和分类建议")}
                </button>
              </fieldset>
            )}
          </div>
        )}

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
