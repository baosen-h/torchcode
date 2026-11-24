"use client";

import { useEffect, useState } from "react";
import { LoaderCircle, Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import { ModelError } from "./model-error";
import { Modal } from "./ui";

type Connection = { provider: "deepseek" | "newapi"; models: string[] };
type TitleChange = { task_id: string; title_zh: string; title_en: string };
type TitlePreview = {
  revision: string;
  tasks: Record<string, { title: string }>;
  changes: TitleChange[];
  remaining: number;
};
const AGENT_PATH = "/problem-agent";

export function ProblemTitleAgent({ onClose, onApplied }: {
  onClose: () => void;
  onApplied: () => Promise<void>;
}) {
  const { t } = useLanguage();
  const [connections, setConnections] = useState<Connection[]>();
  const [provider, setProvider] = useState<Connection["provider"]>("deepseek");
  const [model, setModel] = useState("");
  const [preview, setPreview] = useState<TitlePreview | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState<"preview" | "apply">();
  const [error, setError] = useState<unknown>(null);
  const [updatedCount, setUpdatedCount] = useState<number>();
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
    setUpdatedCount(undefined);
    try {
      const result = await api<TitlePreview>(AGENT_PATH + "/titles/preview", {
        method: "POST", body: JSON.stringify({ provider: connection.provider, model: selectedModel }),
      });
      setPreview(result);
      setSelected(result.changes.map((change) => change.task_id));
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(undefined);
    }
  }

  async function apply() {
    if (!preview || !selected.length || busy) return;
    setBusy("apply");
    setError(null);
    try {
      const result = await api<{ updated: number }>(AGENT_PATH + "/titles/apply", {
        method: "POST", body: JSON.stringify({
          revision: preview.revision,
          changes: preview.changes.filter((change) => selected.includes(change.task_id)),
        }),
      });
      setPreview(null);
      setUpdatedCount(result.updated);
      await onApplied();
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(undefined);
    }
  }

  return <Modal title={t("AI 整理题目标题")} onClose={onClose} isBusy={!!busy} wide>
    <div className="form-stack">
      {!connections && !error && <p role="status">{t("加载中…")}</p>}
      {connections?.length === 0 && <p>{t("请先在出题助手连接模型并刷新列表。")}</p>}
      {connection && <fieldset className="form-stack" disabled={!!busy}>
        <div className="category-cleanup-fields">
          <label className="form-label">{t("模型服务商")}
            <select className="field" value={connection.provider} onChange={(event) => {
              setProvider(event.target.value as Connection["provider"]);
              setModel("");
              setPreview(null);
              setError(null);
            }}>{connections?.map(({ provider }) =>
              <option value={provider} key={provider}>{provider === "deepseek" ? "DeepSeek" : "NewAPI"}</option>)}</select>
          </label>
          <label className="form-label">{t("模型名")}
            <select className="field" value={selectedModel} onChange={(event) => {
              setModel(event.target.value);
              setPreview(null);
              setError(null);
            }}>{connection.models.map((name) => <option key={name}>{name}</option>)}</select>
          </label>
        </div>
        <button type="button" className="button" onClick={() => void analyze()}>
          {busy === "preview" ? <LoaderCircle size={16} className="agent-spinner" /> : <Sparkles size={16} />}
          {t(busy === "preview" ? "正在分析题目标题…" : "分析缺少双语标题的题目")}
        </button>
      </fieldset>}
      <ModelError error={error} />
      {updatedCount !== undefined && <p role="status" className="text-success">{t("已更新 {0} 道题的双语标题。", updatedCount)}</p>}
      {preview && (preview.changes.length ? <>
        <ul className="category-cleanup-changes">{preview.changes.map((change) => <li key={change.task_id}>
          <label><input type="checkbox" disabled={!!busy} checked={selected.includes(change.task_id)}
            onChange={(event) => setSelected((current) => event.target.checked
              ? [...current, change.task_id] : current.filter((id) => id !== change.task_id))} />
            <span><strong>{preview.tasks[change.task_id].title}</strong>
              <small><span lang="zh-CN">{change.title_zh}</span> · <span lang="en">{change.title_en}</span></small></span>
          </label></li>)}</ul>
        {preview.remaining > 0 && <p className="muted">{t("本批之外还有 {0} 道题待整理。", preview.remaining)}</p>}
      </> : <p role="status">{t("题库中的题目已有双语标题。")}</p>)}
    </div>
    <div className="modal-actions">
      <button type="button" className="button" disabled={!!busy} onClick={onClose}>{t("关闭")}</button>
      <button type="button" className="button button-primary" disabled={!!busy || !preview || !selected.length}
        onClick={() => void apply()}>{t(busy === "apply" ? "处理中…" : "应用勾选的建议")}</button>
    </div>
  </Modal>;
}
