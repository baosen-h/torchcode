"use client";

import { useEffect, useState } from "react";
import { LoaderCircle, Sparkles } from "lucide-react";
import { api, type CategoryNames } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import { Modal } from "./ui";
import { ModelError } from "./model-error";

type Provider = "deepseek" | "newapi";
type Connection = { provider: Provider; models: string[] };
type CategoryInfo = CategoryNames & { position: number; task_count: number };
type Preview = { revision: string; categories: Record<string, CategoryInfo>; category_ids: string[] };
const AGENT_PATH = "/problem-agent";

export function CategoryOrderAgent({ onClose, onApplied }: { onClose: () => void; onApplied: () => Promise<void> }) {
  const { t, categoryLabel } = useLanguage();
  const [connections, setConnections] = useState<Connection[] | null>(null);
  const [provider, setProvider] = useState<Provider>("deepseek");
  const [model, setModel] = useState("");
  const [busy, setBusy] = useState<"preview" | "apply" | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const connection = connections?.find((item) => item.provider === provider) ?? connections?.[0];
  const selectedModel = connection?.models.includes(model) ? model : connection?.models[0];

  useEffect(() => {
    const controller = new AbortController();
    void api<Connection[]>(AGENT_PATH + "/connections", { signal: controller.signal })
      .then((items) => setConnections(items.filter((item) => item.models.length > 0)))
      .catch((failure) => { if (!controller.signal.aborted) setError(failure); });
    return () => controller.abort();
  }, []);

  async function analyze() {
    if (!connection || !selectedModel || busy) return;
    setBusy("preview");
    setError(null);
    setPreview(null);
    try {
      setPreview(await api<Preview>(AGENT_PATH + "/categories/order-preview", {
        method: "POST", body: JSON.stringify({ provider: connection.provider, model: selectedModel }),
      }));
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(null);
    }
  }

  async function apply() {
    if (!preview || busy) return;
    setBusy("apply");
    setError(null);
    try {
      await api(AGENT_PATH + "/categories/order-apply", {
        method: "POST", body: JSON.stringify({ revision: preview.revision, category_ids: preview.category_ids }),
      });
      await onApplied();
      onClose();
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(null);
    }
  }

  return <Modal title={t("AI 排序分类")} onClose={onClose} isBusy={!!busy} wide>
    <div className="form-stack">
      {!connections && !error && <p role="status">{t("加载中…")}</p>}
      {connections?.length === 0 && <p className="category-cleanup-status">{t("请先在出题助手连接模型并刷新列表。")}</p>}
      {connection && <fieldset className="form-stack" disabled={!!busy}>
        <div className="category-cleanup-fields">
          <label className="form-label">{t("模型服务商")}
            <select className="field" value={connection.provider} onChange={(event) => {
              setProvider(event.target.value as Provider);
              setModel("");
              setPreview(null);
            }}>
              {connections?.map((item) => <option key={item.provider} value={item.provider}>{item.provider === "deepseek" ? "DeepSeek" : "NewAPI"}</option>)}
            </select>
          </label>
          <label className="form-label">{t("模型名")}
            <select className="field" value={selectedModel} onChange={(event) => { setModel(event.target.value); setPreview(null); }}>
              {connection.models.map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
        </div>
        <button type="button" className="button" onClick={() => void analyze()}>
          {busy === "preview" ? <LoaderCircle size={16} className="agent-spinner" /> : <Sparkles size={16} />}
          {t(busy === "preview" ? "正在生成分类顺序…" : "生成建议顺序")}
        </button>
      </fieldset>}
      <ModelError error={error} />
      {preview && <section className="category-order-preview" aria-labelledby="ai-category-order">
        <h3 id="ai-category-order">{t("建议分类顺序")}</h3>
        <ol>{preview.category_ids.map((id) => <li key={id}>{categoryLabel(preview.categories[id])}</li>)}</ol>
      </section>}
    </div>
    <div className="modal-actions">
      <button type="button" className="button" disabled={!!busy} onClick={onClose}>{t("关闭")}</button>
      <button type="button" className="button button-primary" disabled={!!busy || !preview} onClick={() => void apply()}>
        {t(busy === "apply" ? "处理中…" : "应用建议顺序")}
      </button>
    </div>
  </Modal>;
}
