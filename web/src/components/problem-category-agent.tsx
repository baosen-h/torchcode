"use client";

import { useEffect, useState } from "react";
import { Check, LoaderCircle, Sparkles } from "lucide-react";
import { api, type CategoryNames } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import { Modal } from "./ui";
import { ModelError } from "./model-error";

type Provider = "deepseek" | "newapi";
type Connection = { provider: Provider; models: string[] };
type ProposedCategory = { name_zh: string; name_en: string };
type Assignment = {
  task_id: string;
  category_ids: string[];
  new_categories: ProposedCategory[];
};
type TaskInfo = { id: string; title: string; title_zh: string; title_en: string };
type AssignPreview = {
  revision: string;
  categories: Record<string, CategoryNames>;
  tasks: Record<string, TaskInfo>;
  assignments: Assignment[];
  remaining: number;
};

const AGENT_PATH = "/problem-agent";

export function ProblemCategoryAgent({
  onClose,
  onApplied,
}: {
  onClose: () => void;
  onApplied: (summary: { updated: number; created_categories: number }) => Promise<void>;
}) {
  const { locale, categoryLabel } = useLanguage();
  const zh = locale === "zh-CN";
  const [connections, setConnections] = useState<Connection[] | null>(null);
  const [provider, setProvider] = useState<Provider>("deepseek");
  const [model, setModel] = useState("");
  const [busy, setBusy] = useState<"preview" | "apply" | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [preview, setPreview] = useState<AssignPreview | null>(null);
  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<string>>(new Set());

  const connection = connections?.find((item) => item.provider === provider) ?? connections?.[0];
  const selectedModel = connection?.models.includes(model) ? model : connection?.models[0];

  useEffect(() => {
    const controller = new AbortController();
    void api<Connection[]>(AGENT_PATH + "/connections", { signal: controller.signal })
      .then((items) => setConnections(items.filter((item) => item.models.length > 0)))
      .catch((failure) => {
        if (!controller.signal.aborted) setError(failure);
      });
    return () => controller.abort();
  }, []);

  async function analyze() {
    if (!connection || !selectedModel || busy) return;
    setBusy("preview");
    setError(null);
    setPreview(null);
    try {
      const result = await api<AssignPreview>(AGENT_PATH + "/categories/assign-preview", {
        method: "POST",
        body: JSON.stringify({ provider: connection.provider, model: selectedModel }),
      });
      setPreview(result);
      setSelectedTaskIds(new Set(result.assignments.map((item) => item.task_id)));
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(null);
    }
  }

  function toggleTask(taskId: string) {
    setSelectedTaskIds((current) => {
      const next = new Set(current);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  }

  async function apply() {
    if (!preview || busy) return;
    const chosen = preview.assignments.filter((item) => selectedTaskIds.has(item.task_id));
    if (!chosen.length) return;
    setBusy("apply");
    setError(null);
    try {
      const result = await api<{ updated: number; created_categories: number }>(
        AGENT_PATH + "/categories/assign-apply",
        {
          method: "POST",
          body: JSON.stringify({ revision: preview.revision, assignments: chosen }),
        },
      );
      await onApplied(result);
      if (preview.remaining > 0) {
        setPreview(null);
        setSelectedTaskIds(new Set());
      } else {
        onClose();
      }
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(null);
    }
  }

  function taskLabel(taskId: string): string {
    const info = preview?.tasks[taskId];
    if (!info) return taskId;
    return zh ? info.title_zh || info.title : info.title_en || info.title;
  }

  const chosenCount = preview
    ? preview.assignments.filter((item) => selectedTaskIds.has(item.task_id)).length
    : 0;

  return (
    <Modal
      title={zh ? "AI 自动归类未分类题目" : "Assign Categories to Uncategorized Problems with AI"}
      onClose={onClose}
      isBusy={Boolean(busy)}
      wide
    >
      <div className="form-stack">
        <p className="muted">
          {zh
            ? "读取当前没有分类的题目（每批最多 25 题），优先匹配已有分类，必要时提出双语新分类；勾选确认后再写入。"
            : "Inspects uncategorized problems (up to 25 per batch), matches them to existing categories first, and lets you confirm before saving."}
        </p>

        {!connections && !error && <p role="status">{zh ? "加载中…" : "Loading…"}</p>}
        {connections?.length === 0 && (
          <p className="category-cleanup-status">
            {zh ? "请先在出题助手连接模型并刷新列表。" : "Connect a model in the problem assistant first."}
          </p>
        )}

        {connection && (
          <fieldset className="form-stack" disabled={Boolean(busy)}>
            <div className="category-cleanup-fields">
              <label className="form-label">
                {zh ? "模型服务商" : "Provider"}
                <select
                  className="field"
                  value={connection.provider}
                  onChange={(event) => {
                    setProvider(event.target.value as Provider);
                    setModel("");
                    setPreview(null);
                  }}
                >
                  {connections?.map((item) => (
                    <option key={item.provider} value={item.provider}>
                      {item.provider === "deepseek" ? "DeepSeek" : "NewAPI"}
                    </option>
                  ))}
                </select>
              </label>
              <label className="form-label">
                {zh ? "模型名" : "Model"}
                <select
                  className="field"
                  value={selectedModel}
                  onChange={(event) => {
                    setModel(event.target.value);
                    setPreview(null);
                  }}
                >
                  {connection.models.map((item) => (
                    <option key={item}>{item}</option>
                  ))}
                </select>
              </label>
            </div>
            <button type="button" className="button" onClick={() => void analyze()}>
              {busy === "preview" ? <LoaderCircle size={16} className="agent-spinner" /> : <Sparkles size={16} />}
              {busy === "preview"
                ? zh
                  ? "正在分析未分类题目…"
                  : "Analyzing uncategorized problems…"
                : zh
                  ? "生成归类建议"
                  : "Analyze uncategorized problems"}
            </button>
          </fieldset>
        )}

        <ModelError error={error} />

        {preview && preview.assignments.length === 0 && (
          <div className="success-notice" role="status">
            <Check size={16} />
            {zh ? "当前所有题目都已经归类完毕。" : "All problems already have categories."}
          </div>
        )}

        {preview && preview.assignments.length > 0 && (
          <section className="category-order-preview" aria-label={zh ? "归类建议预览" : "Assignment preview"}>
            <h3>
              {zh
                ? `本批 ${preview.assignments.length} 题（剩余待处理 ${preview.remaining} 题）`
                : `${preview.assignments.length} suggested (${preview.remaining} remaining)`}
            </h3>
            <ul className="category-assign-list">
              {preview.assignments.map((item) => (
                <li key={item.task_id} className="category-assign-row">
                  <label>
                    <input
                      type="checkbox"
                      checked={selectedTaskIds.has(item.task_id)}
                      onChange={() => toggleTask(item.task_id)}
                    />
                    <span className="category-assign-title">{taskLabel(item.task_id)}</span>
                  </label>
                  <div className="category-assign-tags">
                    {item.category_ids.map((cid) => (
                      <span className="tag" key={cid}>
                        {preview.categories[cid] ? categoryLabel(preview.categories[cid]) : cid}
                      </span>
                    ))}
                    {item.new_categories.map((cat) => (
                      <span className="tag tag-new" key={`${cat.name_zh}:${cat.name_en}`}>
                        + {zh ? cat.name_zh : cat.name_en}
                      </span>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <div className="modal-actions">
        <button type="button" className="button" disabled={Boolean(busy)} onClick={onClose}>
          {zh ? "关闭" : "Close"}
        </button>
        <button
          type="button"
          className="button button-primary"
          disabled={Boolean(busy) || chosenCount === 0}
          onClick={() => void apply()}
        >
          {busy === "apply"
            ? zh
              ? "正在归类…"
              : "Applying…"
            : zh
              ? `应用已勾选 (${chosenCount})`
              : `Apply selected (${chosenCount})`}
        </button>
      </div>
    </Modal>
  );
}
