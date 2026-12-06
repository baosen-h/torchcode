"use client";

import { useEffect, useState } from "react";
import { LoaderCircle, Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import { type DocumentOrganizationChange, type StoredDocument } from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";
import { ModelError } from "./model-error";
import { Modal } from "./ui";

type Connection = { provider: "deepseek" | "newapi"; models: string[] };
type Preview = { changes: DocumentOrganizationChange[]; filenames_only: string[] };

const agentPath = "/problem-agent";
const batchSize = 8;

export function DocumentOrganizationAgent({ documents, onClose, onApplied }: {
  documents: StoredDocument[];
  onClose: () => void;
  onApplied: () => void;
}) {
  const { t, locale } = useLanguage();
  const [connections, setConnections] = useState<Connection[] | null>(null);
  const [provider, setProvider] = useState("");
  const [model, setModel] = useState("");
  const [busy, setBusy] = useState<"preview" | "apply" | null>(null);
  const [processed, setProcessed] = useState(0);
  const [error, setError] = useState<unknown>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [excluded, setExcluded] = useState(new Set<string>());
  const connection = connections?.find((entry) => entry.provider === provider) ?? connections?.[0];
  const selectedModel = connection?.models.includes(model) ? model : connection?.models[0];
  const documentsById = new Map(documents.map((entry) => [entry.id, entry]));
  const accepted = preview?.changes.filter((change) => !excluded.has(change.id)) ?? [];

  useEffect(() => {
    const controller = new AbortController();
    void api<Connection[]>(agentPath + "/connections", { signal: controller.signal })
      .then((result) => setConnections(result.filter((entry) => entry.models.length > 0)))
      .catch((failure) => { if (!controller.signal.aborted) setError(failure); });
    return () => controller.abort();
  }, []);

  function clearPreview() {
    setPreview(null);
    setExcluded(new Set());
  }

  async function analyze() {
    if (!connection || !selectedModel || busy) return;
    const isResuming = preview && preview.changes.length < documents.length;
    const changes = isResuming ? [...preview.changes] : [];
    const filenamesOnly = isResuming ? [...preview.filenames_only] : [];
    const proposed = new Map<string, [string, string]>(changes.map((item) => [
      item.category_en.toLowerCase(), [item.category_zh, item.category_en],
    ]));
    if (!isResuming) clearPreview();
    setProcessed(changes.length);
    setBusy("preview");
    setError(null);
    try {
      for (let start = changes.length; start < documents.length; start += batchSize) {
        const ids = documents.slice(start, start + batchSize).map((entry) => entry.id);
        const result = await api<Preview>(agentPath + "/documents/preview", {
          method: "POST",
          body: JSON.stringify({ provider: connection.provider, model: selectedModel, document_ids: ids,
            suggested_categories: Array.from(proposed.values()).slice(-80) }),
        });
        changes.push(...result.changes);
        filenamesOnly.push(...result.filenames_only);
        for (const change of result.changes) proposed.set(change.category_en.toLowerCase(), [change.category_zh, change.category_en]);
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
      await api(agentPath + "/documents/apply", { method: "POST", body: JSON.stringify({ changes: accepted }) });
      onApplied();
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(null);
    }
  }

  return <Modal title={t(documents.length === 1 ? "AI 整理这份文档" : "AI 整理全部文档")} onClose={onClose} isBusy={!!busy} wide>
    <div className="form-stack">
      <p className="muted">{t("生成建议会将文件名和少量可提取的文字发送给所选模型。先预览，再选择要应用的建议。")}</p>
      {!connections && !error && <p role="status">{t("加载中…")}</p>}
      {connections?.length === 0 && <p>{t("请先在出题助手连接模型并刷新列表。")}</p>}
      {connection && <fieldset className="form-stack" disabled={!!busy}>
        <div className="category-cleanup-fields">
          <label className="form-label">{t("模型服务商")}
            <select className="field" value={connection.provider} onChange={(event) => { setProvider(event.target.value); setModel(""); clearPreview(); }}>
              {connections?.map((entry) => <option key={entry.provider} value={entry.provider}>{entry.provider === "deepseek" ? "DeepSeek" : "NewAPI"}</option>)}
            </select>
          </label>
          <label className="form-label">{t("模型名")}
            <select className="field" value={selectedModel} onChange={(event) => { setModel(event.target.value); clearPreview(); }}>
              {connection.models.map((entry) => <option key={entry}>{entry}</option>)}
            </select>
          </label>
        </div>
        <button type="button" className="button" onClick={() => void analyze()}>
          {busy === "preview" ? <LoaderCircle size={16} className="agent-spinner" /> : <Sparkles size={16} />}
          {busy === "preview" ? t("正在整理文档 {0}/{1}…", processed, documents.length) : t("生成名称和分类建议")}
        </button>
      </fieldset>}
      <ModelError error={error} />
      {preview && <section className="document-organization-preview" aria-label={t("文档整理建议")}>
        {preview.changes.length < documents.length && <p role="status">{t("已有 {0} 份建议，剩余文档可重新生成。", preview.changes.length)}</p>}
        {preview.changes.map((change) => {
          const title = locale === "en" ? change.title_en : change.title_zh;
          const translatedTitle = locale === "en" ? change.title_zh : change.title_en;
          return <label className="document-suggestion" key={change.id}>
            <input type="checkbox" checked={!excluded.has(change.id)} disabled={!!busy} onChange={(event) => {
              const next = new Set(excluded);
              if (event.target.checked) next.delete(change.id);
              else next.add(change.id);
              setExcluded(next);
            }} />
            <span><strong>{title}</strong><span>{translatedTitle}</span><small>{documentsById.get(change.id)?.name}</small>
              <small>{change.category_zh} / {change.category_en}</small>
              {preview.filenames_only.includes(change.id) && <small>{t("根据文件名推断")}</small>}
            </span>
          </label>;
        })}
      </section>}
    </div>
    <div className="modal-actions">
      <button type="button" className="button" onClick={onClose} disabled={!!busy}>{t("关闭")}</button>
      <button type="button" className="button button-primary" onClick={() => void apply()} disabled={!!busy || !accepted.length}>
        {busy === "apply" ? t("处理中…") : t("应用 {0} 份建议", accepted.length)}
      </button>
    </div>
  </Modal>;
}
