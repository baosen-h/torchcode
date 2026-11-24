"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { LoaderCircle, Sparkles } from "lucide-react";
import { api, type CategoryNames } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import { Modal } from "./ui";
import { ModelError } from "./model-error";

type Connection = { provider: "deepseek" | "newapi"; models: string[] };
type Change = { target_id: string; source_ids: string[]; name_zh: string; name_en: string };
type CategoryInfo = CategoryNames & { position: number; task_count: number };
type Preview = { revision: string; changes: Change[]; categories: Record<string, CategoryInfo>; category_ids: string[] };
type Result = { merged: number; renamed: number; ordered: boolean };

const AGENT_PATH = "/problem-agent";
const PROVIDER_NAMES = { deepseek: "DeepSeek", newapi: "NewAPI" };

export function CategoryCleanup({ onClose, onApplied }: { onClose: () => void; onApplied: (result: Result) => void }) {
  const { t, categoryLabel } = useLanguage();
  const [connections, setConnections] = useState<Connection[] | null>(null);
  const [provider, setProvider] = useState<Connection["provider"]>("deepseek");
  const [model, setModel] = useState("");
  const [busy, setBusy] = useState<"preview" | "apply" | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [useSuggestedOrder, setUseSuggestedOrder] = useState(true);
  const connection = connections?.find((item) => item.provider === provider) ?? connections?.[0];
  const modelName = connection?.models.includes(model) ? model : connection?.models[0];
  const chosenChanges = preview?.changes.filter((change) => selected.includes(change.target_id)) ?? [];
  const changesById = new Map(chosenChanges.map((change) => [change.target_id, change]));
  const mergedIds = new Set(chosenChanges.flatMap((change) => change.source_ids));
  const suggestedOrder = preview?.category_ids.filter((id) => !mergedIds.has(id)) ?? [];
  const currentOrder = Object.entries(preview?.categories ?? {}).filter(([id]) => !mergedIds.has(id))
    .sort(([, left], [, right]) => left.position - right.position || left.name.localeCompare(right.name))
    .map(([id]) => id);
  const hasOrderChange = suggestedOrder.some((id, index) => id !== currentOrder[index]);
  const shouldApplyOrder = hasOrderChange && useSuggestedOrder;

  useEffect(() => {
    const controller = new AbortController();
    void api<Connection[]>(AGENT_PATH + "/connections", { signal: controller.signal })
      .then((items) => setConnections(items.filter((item) => item.models.length > 0)))
      .catch((failure) => { if (!controller.signal.aborted) setError(failure); });
    return () => controller.abort();
  }, []);

  async function analyze() {
    if (!connection || !modelName || busy) return;
    setBusy("preview");
    setError(null);
    setPreview(null);
    try {
      const plan = await api<Preview>(AGENT_PATH + "/categories/preview", {
        method: "POST", body: JSON.stringify({ provider: connection.provider, model: modelName }),
      });
      setPreview(plan);
      setSelected(plan.changes.map((change) => change.target_id));
      setUseSuggestedOrder(true);
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(null);
    }
  }

  async function apply() {
    if (!preview || (!chosenChanges.length && !shouldApplyOrder) || busy) return;
    setBusy("apply");
    setError(null);
    try {
      const result = await api<Result>(AGENT_PATH + "/categories/apply", {
        method: "POST", body: JSON.stringify({
          revision: preview.revision,
          changes: chosenChanges,
          ...(shouldApplyOrder ? { category_ids: suggestedOrder } : {}),
        }),
      });
      onApplied(result);
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(null);
    }
  }

  return <Modal title={t("AI 整理分类")} onClose={onClose} isBusy={!!busy} wide>
    <div className="form-stack">
      {!connections && !error && <p className="category-cleanup-status" role="status">{t("加载中…")}</p>}
      {connections?.length === 0 && <div className="agent-panel-actions">
        <span className="category-cleanup-status">{t("请先在出题助手连接模型并刷新列表。")}</span>
        <Link href="/problems" className="button button-small">{t("前往题库")}</Link>
      </div>}
      {connection && <fieldset className="form-stack" disabled={!!busy}>
        <div className="category-cleanup-fields">
          <label className="form-label">{t("模型服务商")}
            <select className="field" value={connection.provider} onChange={(event) => {
              setProvider(event.target.value as Connection["provider"]);
              setModel("");
              setPreview(null);
            }}>
              {connections?.map((item) => <option key={item.provider} value={item.provider}>{PROVIDER_NAMES[item.provider]}</option>)}
            </select>
          </label>
          <label className="form-label">{t("模型名")}
            <select className="field" value={modelName} onChange={(event) => { setModel(event.target.value); setPreview(null); }}>
              {connection.models.map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
        </div>
        <button type="button" className="button" onClick={() => void analyze()}>
          {busy === "preview" ? <LoaderCircle size={16} className="agent-spinner" /> : <Sparkles size={16} />}
          {t(busy === "preview" ? "正在分析分类…" : "分析分类")}
        </button>
      </fieldset>}
      <ModelError error={error} />
      {preview && <div className="form-stack">
        <p className="category-cleanup-status" role="status">{preview.changes.length
          ? t("已勾选 {0} 项，共 {1} 项建议。", chosenChanges.length, preview.changes.length)
          : t("没有发现需要合并或更新双语名称的分类。")}</p>
        {!!preview.changes.length && <ul className="category-cleanup-changes">
          {preview.changes.map((change) => {
            const target = preview.categories[change.target_id];
            const name = categoryLabel({ name: target.name, name_zh: change.name_zh, name_en: change.name_en });
            return <li key={change.target_id}><label>
              <input type="checkbox" disabled={!!busy} checked={selected.includes(change.target_id)} onChange={(event) => {
                setSelected(event.target.checked ? [...selected, change.target_id] : selected.filter((id) => id !== change.target_id));
              }} />
              <span>
                <strong>{change.source_ids.length ? t("合并至「{0}」", name) : t("更新「{0}」的双语名称", categoryLabel(target))}</strong>
                <small><span lang="zh-CN">{change.name_zh}</span>{change.name_en !== change.name_zh && <> · <span lang="en">{change.name_en}</span></>}</small>
                {!!change.source_ids.length && <small>{change.source_ids.map((id) => {
                  const source = preview.categories[id];
                  return t("{0}（{1} 题）", categoryLabel(source), source.task_count);
                }).join(" · ")}</small>}
              </span>
            </label></li>;
          })}
        </ul>}
        <section className="category-order-preview" aria-labelledby="suggested-category-order">
          <h3 id="suggested-category-order">{t("建议分类顺序")}</h3>
          {hasOrderChange ? <>
            <label className="category-order-toggle"><input type="checkbox" checked={useSuggestedOrder} disabled={!!busy}
              onChange={(event) => setUseSuggestedOrder(event.target.checked)} />{t("应用建议顺序")}</label>
            <ol>
              {suggestedOrder.map((id) => <li key={id}>{categoryLabel({ ...preview.categories[id], ...changesById.get(id) })}</li>)}
            </ol>
          </> : <p className="category-cleanup-status">{t("建议顺序与当前顺序一致。")}</p>}
        </section>
      </div>}
    </div>
    <div className="modal-actions">
      <button type="button" className="button" disabled={!!busy} onClick={onClose}>{t("关闭")}</button>
      <button type="button" className="button button-primary" disabled={!!busy || (!chosenChanges.length && !shouldApplyOrder)} onClick={() => void apply()}>
        {t(busy === "apply" ? "处理中…" : "应用勾选的建议")}
      </button>
    </div>
  </Modal>;
}
