"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { FolderTree, GitBranch, LoaderCircle, RotateCcw, Sparkles } from "lucide-react";
import { api, errorMessage, type CategoryNames } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import type { UniverseLayout } from "@/lib/problem-universe";
import { Modal } from "./ui";
import { ModelError } from "./model-error";

type Provider = "deepseek" | "newapi";
type Connection = { provider: Provider; models: string[] };
type CategoryInfo = CategoryNames & { position: number; task_count: number };
type OrganizePreview = {
  revision: string;
  layout: UniverseLayout;
  suggested_category_order: string[];
  categories: Record<string, CategoryInfo>;
};

const AGENT_PATH = "/problem-agent";

export function UniverseOrganizer({
  hasCustomLayout,
  onClose,
  onApplied,
  onReset,
}: {
  hasCustomLayout: boolean;
  onClose: () => void;
  onApplied: (syncedCategories: boolean) => Promise<void>;
  onReset: () => Promise<void>;
}) {
  const { locale, categoryLabel } = useLanguage();
  const zh = locale === "zh-CN";
  const [connections, setConnections] = useState<Connection[] | null>(null);
  const [provider, setProvider] = useState<Provider>("deepseek");
  const [model, setModel] = useState("");
  const [instruction, setInstruction] = useState("");
  const [syncCategories, setSyncCategories] = useState(true);
  const [busy, setBusy] = useState<"preview" | "apply" | "reset" | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [preview, setPreview] = useState<OrganizePreview | null>(null);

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

  async function generatePreview() {
    if (!connection || !selectedModel || busy) return;
    setBusy("preview");
    setError(null);
    setPreview(null);
    try {
      const response = await api<OrganizePreview>(AGENT_PATH + "/universe/organize-preview", {
        method: "POST",
        body: JSON.stringify({
          provider: connection.provider,
          model: selectedModel,
          locale,
          instruction,
        }),
      });
      setPreview(response);
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(null);
    }
  }

  async function applyLayout() {
    if (!preview || busy) return;
    setBusy("apply");
    setError(null);
    try {
      await api(AGENT_PATH + "/universe/organize-apply", {
        method: "POST",
        body: JSON.stringify({
          revision: preview.revision,
          layout: preview.layout,
          sync_category_order: syncCategories,
        }),
      });
      await onApplied(syncCategories);
      onClose();
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(null);
    }
  }

  async function resetToDefault() {
    if (busy) return;
    setBusy("reset");
    setError(null);
    try {
      await api("/universe/paths", { method: "DELETE" });
      await onReset();
      onClose();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal
      title={zh ? "AI 整理题目宇宙（联动分类管理）" : "Organize Problem Universe with AI"}
      onClose={onClose}
      isBusy={Boolean(busy)}
      wide
    >
      <div className="form-stack universe-organizer-body">
        <p className="universe-organizer-intro">
          {zh
            ? "基于你工作区里的真实分类（沿用「AI 排序分类」的顺序），自动拆分成多条自然长度的知识轨道与有向先修箭头，并可选择将拓扑学习顺序同步回分类列表。"
            : "Reads your real workspace categories (preserving your AI-sorted category order), groups them into natural-length tracks with directed prerequisite arrows, and optionally syncs the resulting order back to Categories."}
          {" "}
          <Link href="/categories" className="universe-organizer-cat-link">
            <FolderTree size={13} />
            {zh ? "前往分类管理" : "Open Categories"}
          </Link>
        </p>

        {!connections && !error && <p role="status">{zh ? "正在读取已连接模型…" : "Loading models…"}</p>}
        {connections?.length === 0 && (
          <p className="category-cleanup-status">
            {zh ? "请先在题库的出题助手中连接一个模型。" : "Connect a model in the problem assistant first."}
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
            <label className="form-label">
              {zh ? "组织偏好（可选）" : "Organizing preference (optional)"}
              <input
                type="text"
                className="field"
                maxLength={600}
                value={instruction}
                onChange={(event) => setInstruction(event.target.value)}
                placeholder={
                  zh
                    ? "例如：按算法、PyTorch 底层、LLM 工程三条轨道展开，把入门分类放最前面……"
                    : "e.g. Group into Algorithms, PyTorch Internals, and AI Systems with fundamentals first…"
                }
              />
            </label>
            <button type="button" className="button" onClick={() => void generatePreview()}>
              {busy === "preview" ? <LoaderCircle size={16} className="agent-spinner" /> : <Sparkles size={16} />}
              {busy === "preview"
                ? zh
                  ? "正在整理分类与有向路线…"
                  : "Organizing tracks & edges…"
                : zh
                  ? "生成星图组织预览"
                  : "Preview organized universe"}
            </button>
          </fieldset>
        )}

        <ModelError error={error} />

        {preview && (
          <section className="universe-organizer-preview" aria-label={zh ? "星图预览" : "Universe preview"}>
            <div className="universe-organizer-stats">
              <span>
                <strong>{preview.layout.tracks.length}</strong> {zh ? "条轨道" : "tracks"}
              </span>
              <span>
                <strong>{preview.layout.nodes.length}</strong> {zh ? "个节点" : "nodes"}
              </span>
              <span>
                <strong>{preview.layout.edges.length}</strong> {zh ? "条有向连接" : "directed edges"}
              </span>
            </div>

            <div className="universe-organizer-tracks">
              {preview.layout.tracks.map((track) => {
                const trackNodes = preview.layout.nodes.filter((node) => node.track_id === track.id);
                return (
                  <div className="universe-organizer-track-card" key={track.id}>
                    <h4>
                      <i style={{ background: track.accent }} aria-hidden="true" />
                      {zh ? track.zh : track.en}
                    </h4>
                    <div className="universe-organizer-node-flow">
                      {trackNodes.map((node, index) => (
                        <span key={node.id} className={"universe-organizer-chip " + node.kind}>
                          {index > 0 && <em aria-hidden="true">→</em>}
                          {zh ? node.zh : node.en}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>

            {preview.layout.edges.length > 0 && (
              <details className="universe-organizer-edges">
                <summary>
                  <GitBranch size={13} />
                  {zh
                    ? `查看 ${preview.layout.edges.length} 条连接关系说明`
                    : `Inspect ${preview.layout.edges.length} connection explanations`}
                </summary>
                <ul>
                  {preview.layout.edges.map((edge) => {
                    const sourceNode = preview.layout.nodes.find((item) => item.id === edge.source);
                    const targetNode = preview.layout.nodes.find((item) => item.id === edge.target);
                    return (
                      <li key={`${edge.source}->${edge.target}`}>
                        <strong>
                          {(zh ? sourceNode?.zh : sourceNode?.en) ?? edge.source} →{" "}
                          {(zh ? targetNode?.zh : targetNode?.en) ?? edge.target}
                        </strong>
                        <span>{zh ? edge.reason_zh : edge.reason_en}</span>
                      </li>
                    );
                  })}
                </ul>
              </details>
            )}

            <label className="universe-organizer-sync">
              <input
                type="checkbox"
                checked={syncCategories}
                onChange={(event) => setSyncCategories(event.target.checked)}
              />
              <span>
                {zh
                  ? "同时将拓扑学习顺序同步到「分类管理」（题库筛选栏顺序将与星图保持一致）"
                  : "Also sync this topological learning order back to Categories"}
              </span>
            </label>

            {syncCategories && preview.suggested_category_order.length > 0 && (
              <details className="universe-organizer-edges">
                <summary>{zh ? "预览同步后的分类顺序" : "Preview synced category order"}</summary>
                <ol>
                  {preview.suggested_category_order.map((id) => (
                    <li key={id}>
                      {preview.categories[id] ? categoryLabel(preview.categories[id]) : id}
                    </li>
                  ))}
                </ol>
              </details>
            )}
          </section>
        )}
      </div>

      <div className="modal-actions universe-organizer-actions">
        {hasCustomLayout && (
          <button
            type="button"
            className="button"
            disabled={Boolean(busy)}
            onClick={() => void resetToDefault()}
          >
            <RotateCcw size={14} />
            {busy === "reset" ? (zh ? "重置中…" : "Resetting…") : zh ? "恢复默认图谱" : "Reset to default"}
          </button>
        )}
        <div className="universe-organizer-actions-right">
          <button type="button" className="button" disabled={Boolean(busy)} onClick={onClose}>
            {zh ? "关闭" : "Close"}
          </button>
          <button
            type="button"
            className="button button-primary"
            disabled={Boolean(busy) || !preview}
            onClick={() => void applyLayout()}
          >
            {busy === "apply"
              ? zh
                ? "正在应用…"
                : "Applying…"
              : zh
                ? "应用到题目宇宙"
                : "Apply to Universe"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
