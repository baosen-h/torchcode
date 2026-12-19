"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  Check,
  CheckCheck,
  CircleDashed,
  Copy,
  Download,
  GripVertical,
  Loader2,
  Paperclip,
  Plus,
  RefreshCw,
  Sparkles,
  TriangleAlert,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import { MarkdownContent as Markdown } from "./markdown-content";
import { Modal } from "./ui";
import { Popover, PopoverContent, PopoverTrigger, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Tip } from "./primitives";

type WishStatus = "draft" | "ready" | "running" | "in_review" | "done" | "blocked";
type WishScope = "ui" | "api" | "docs" | "course" | "ops";

type Wish = {
  id: string;
  title: string;
  spec_md: string;
  scope: WishScope;
  priority: number;
  rank: number;
  status: WishStatus;
  claimed_by_model: string;
  branch_name: string;
  pr_url: string;
  error_log: string;
  notes: string;
  started_at: string;
  created_at: string;
  updated_at: string;
  attachments: { id: string; filename: string; mime_type: string; size_bytes: number; url: string }[];
};

type Snapshot = {
  wishes: Wish[];
  config: {
    auto_consume: boolean;
    consume_top_n: number;
    target_wish_id: string;
    max_concurrency: number;
    max_in_review: number;
  };
  telemetry: { running: number; in_review: number; ready: number; blocked: number; done: number; draft: number; total: number };
  window_rank: number | null;
  scopes_in_flight: string[];
};

const SCOPES: WishScope[] = ["ui", "api", "docs", "course", "ops"];
const PRIORITY_LABELS: Record<string, string> = { "1": "P0 最高", "2": "P1 高", "3": "P2 中", "4": "P3 低", "5": "P4 最低" };
const SPEC_TEMPLATE = `## 目标与范围\n\n- 要解决什么：\n- 不做什么：\n\n## 涉及文件\n\n- \n\n## 验收与测试命令\n\n- \n`;

function StatusIcon({ status }: { status: WishStatus }) {
  if (status === "running") return <Loader2 size={15} className="spin" aria-hidden="true" />;
  if (status === "in_review") return <Check size={15} aria-hidden="true" />;
  if (status === "done") return <CheckCheck size={15} aria-hidden="true" />;
  if (status === "blocked") return <TriangleAlert size={15} aria-hidden="true" />;
  return <CircleDashed size={15} aria-hidden="true" />;
}

function elapsed(startedAt: string, now: number): string {
  if (!startedAt) return "";
  const started = Date.parse(startedAt);
  if (Number.isNaN(started)) return "";
  const seconds = Math.max(0, Math.floor((now - started) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${seconds % 60}s`;
}

export function WishlistBoard() {
  const { t } = useLanguage();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isCreating, setIsCreating] = useState(false);
  const [promptWish, setPromptWish] = useState<{ id: string; title: string; prompt: string } | null>(null);
  const [dragId, setDragId] = useState("");
  const [dropId, setDropId] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const data = await api<Snapshot>("/api/wishes");
      setSnapshot(data);
      setError("");
      setSelectedId((current) => current || data.wishes[0]?.id || "");
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const selected = useMemo(
    () => snapshot?.wishes.find((wish) => wish.id === selectedId) ?? null,
    [snapshot, selectedId],
  );

  async function apply(result: Promise<Snapshot>, successMessage?: string) {
    try {
      const data = await result;
      setSnapshot(data);
      setError("");
      if (successMessage) toast.success(successMessage);
    } catch (failure) {
      const message = errorMessage(failure);
      setError(message);
      toast.error(message);
    }
  }

  async function uploadAttachment(wishId: string, file: File): Promise<Snapshot> {
    const body = await file.arrayBuffer();
    return api<Snapshot>(`/api/wishes/${wishId}/attachments?filename=${encodeURIComponent(file.name)}`, {
      method: "POST",
      body: body,
      headers: { "Content-Type": file.type || "application/octet-stream" },
    });
  }

  async function handlePaste(event: React.ClipboardEvent) {
    const items = Array.from(event.clipboardData?.items ?? []);
    const images = items.filter((item) => item.type.startsWith("image/"));
    if (!images.length || !selected) return;
    event.preventDefault();
    for (const item of images) {
      const file = item.getAsFile();
      if (!file) continue;
      try {
        await apply(uploadAttachment(selected.id, file));
      } catch {
        /* handled inside apply */
      }
    }
  }

  async function handleDrop(event: React.DragEvent) {
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (!files.length || !selected) return;
    event.preventDefault();
    for (const file of files) {
      try {
        await apply(uploadAttachment(selected.id, file));
      } catch {
        /* handled inside apply */
      }
    }
  }

  async function reorder(sourceId: string, targetId: string) {
    if (!snapshot || sourceId === targetId) return;
    const ids = snapshot.wishes.map((wish) => wish.id);
    const from = ids.indexOf(sourceId);
    const to = ids.indexOf(targetId);
    if (from < 0 || to < 0) return;
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    await apply(api<Snapshot>("/api/wishes/reorder", { method: "POST", body: JSON.stringify({ ids }) }));
  }

  async function openPrompt(wish: Wish) {
    try {
      const data = await api<{ prompt: string }>(`/api/wishes/${wish.id}/prompt`);
      setPromptWish({ id: wish.id, title: wish.title, prompt: data.prompt });
    } catch (failure) {
      toast.error(errorMessage(failure));
    }
  }

  const config = snapshot?.config;
  const telemetry = snapshot?.telemetry;

  return (
    <main className="wishlist-page">
      <div className="wishlist-toolbar">
        <div className="wishlist-heading">
          <h1>{t("许愿池")}</h1>
          <p className="muted">{t("把想做的事写成需求，由本地 Agent 领取并交付；阀门决定谁能被认领。")}</p>
        </div>
        <div className="wishlist-toolbar-actions">
          {telemetry && config && (
            <span className="wishlist-telemetry" title={t("运行中 / 待审 占用情况")}>
              {t("运行中 {0}/{1}", telemetry.running, config.max_concurrency)}
              <span className="wishlist-telemetry-dot">·</span>
              {t("待审 {0}/{1}", telemetry.in_review, config.max_in_review)}
            </span>
          )}
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" className="button button-small">
                {config?.auto_consume ? <Sparkles size={14} /> : <X size={14} />}
                {config?.auto_consume
                  ? config.target_wish_id
                    ? t("指定执行")
                    : t("允许消费前 {0} 位", config.consume_top_n)
                  : t("暂停消费")}
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="wishlist-valve">
              <div className="wishlist-valve-row">
                <span className="wishlist-valve-label">{t("消费方式")}</span>
                <div className="wishlist-valve-modes">
                  <button
                    type="button"
                    className={`button button-small${config && !config.auto_consume && !config.target_wish_id ? " is-active" : ""}`}
                    onClick={() => void apply(api<Snapshot>("/api/wishes/config", { method: "PATCH", body: JSON.stringify({ auto_consume: false, clear_target: true }) }))}
                  >
                    {t("暂停消费")}
                  </button>
                  <button
                    type="button"
                    className={`button button-small${config?.auto_consume && !config.target_wish_id ? " is-active" : ""}`}
                    onClick={() => void apply(api<Snapshot>("/api/wishes/config", { method: "PATCH", body: JSON.stringify({ auto_consume: true, clear_target: true, consume_top_n: Math.max(1, config?.consume_top_n || 1) }) }))}
                  >
                    {t("允许消费前 N 位")}
                  </button>
                  <button
                    type="button"
                    className={`button button-small${config?.target_wish_id ? " is-active" : ""}`}
                    disabled={!snapshot?.wishes.some((wish) => wish.status === "ready")}
                    onClick={() => {
                      const first = snapshot?.wishes.find((wish) => wish.status === "ready");
                      if (first) void apply(api<Snapshot>("/api/wishes/config", { method: "PATCH", body: JSON.stringify({ target_wish_id: first.id }) }));
                    }}
                  >
                    {t("搜索指定某条")}
                  </button>
                </div>
              </div>
              <div className="wishlist-valve-row">
                <span className="wishlist-valve-label">{t("剩余额度")}</span>
                <input
                  className="field wishlist-valve-number"
                  type="number"
                  min={0}
                  max={50}
                  value={config?.consume_top_n ?? 0}
                  onChange={(event) => {
                    const next = Math.max(0, Math.min(50, Number(event.target.value) || 0));
                    void apply(api<Snapshot>("/api/wishes/config", { method: "PATCH", body: JSON.stringify({ consume_top_n: next }) }));
                  }}
                />
              </div>
              <div className="wishlist-valve-row">
                <span className="wishlist-valve-label">{t("并发上限")}</span>
                <Select
                  value={String(config?.max_concurrency ?? 1)}
                  onValueChange={(value) => void apply(api<Snapshot>("/api/wishes/config", { method: "PATCH", body: JSON.stringify({ max_concurrency: Number(value) }) }))}
                >
                  <SelectTrigger className="wishlist-valve-select"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="1">1</SelectItem>
                    <SelectItem value="2">2</SelectItem>
                  </SelectContent>
                </Select>
                <span className="wishlist-valve-label">{t("待审上限")}</span>
                <input
                  className="field wishlist-valve-number"
                  type="number"
                  min={1}
                  max={3}
                  value={config?.max_in_review ?? 3}
                  onChange={(event) => {
                    const next = Math.max(1, Math.min(3, Number(event.target.value) || 1));
                    void apply(api<Snapshot>("/api/wishes/config", { method: "PATCH", body: JSON.stringify({ max_in_review: next }) }));
                  }}
                />
              </div>
              {config?.target_wish_id && (
                <p className="muted wishlist-valve-note">{t("当前指定：{0}", snapshot?.wishes.find((wish) => wish.id === config.target_wish_id)?.title ?? config.target_wish_id)}</p>
              )}
            </PopoverContent>
          </Popover>
          <Tip content={t("刷新许愿池")}>
            <button type="button" className="icon-button" aria-label={t("刷新许愿池")} onClick={() => void load()}>
              <RefreshCw size={16} />
            </button>
          </Tip>
          <button type="button" className="button button-primary" onClick={() => setIsCreating(true)}>
            <Plus size={15} />{t("新建许愿")}
          </button>
        </div>
      </div>

      {error && <p className="wishlist-error" role="alert">{error}</p>}

      <div className="wishlist-panes">
        <section className="wishlist-queue" aria-label={t("许愿队列")}>
          {isLoading && <p className="muted">{t("正在加载许愿池…")}</p>}
          {!isLoading && !snapshot?.wishes.length && <p className="muted">{t("还没有许愿。点右上角新建一条。")}</p>}
          {snapshot?.wishes.map((wish) => {
            const isCut = snapshot.window_rank !== null && wish.rank === snapshot.window_rank;
            const isLast = wish.id === snapshot.wishes[snapshot.wishes.length - 1]?.id;
            return (
              <div key={wish.id}>
                <div
                  className={`wishlist-row status-${wish.status}${wish.id === selectedId ? " is-selected" : ""}${wish.id === dropId ? " is-drop-target" : ""}`}
                  draggable
                  onDragStart={() => setDragId(wish.id)}
                  onDragEnd={() => { setDragId(""); setDropId(""); }}
                  onDragOver={(event) => { event.preventDefault(); setDropId(wish.id); }}
                  onDrop={(event) => { event.preventDefault(); void reorder(dragId, wish.id); setDragId(""); setDropId(""); }}
                  onClick={() => setSelectedId(wish.id)}
                >
                  <GripVertical size={14} className="wishlist-grip" aria-hidden="true" />
                  <span className={`wishlist-status status-${wish.status}`}><StatusIcon status={wish.status} /></span>
                  <div className="wishlist-row-main">
                    <span className="wishlist-row-title">{wish.title}</span>
                    <div className="wishlist-row-meta">
                      <span className="wishlist-chip scope-{wish.scope}">{wish.scope}</span>
                      <span className="wishlist-chip">{PRIORITY_LABELS[String(wish.priority)] ?? `P${wish.priority}`}</span>
                      {wish.claimed_by_model && <span className="wishlist-chip model">{wish.claimed_by_model}</span>}
                      {wish.status === "running" && <span className="wishlist-chip mono">{elapsed(wish.started_at, now)}</span>}
                      {wish.pr_url && <a className="wishlist-chip link" href={wish.pr_url} target="_blank" rel="noopener noreferrer" onClick={(event) => event.stopPropagation()}>PR</a>}
                      {wish.notes && <span className="wishlist-chip mono">{wish.notes}</span>}
                      {wish.attachments.length > 0 && <span className="wishlist-chip"><Paperclip size={11} />{wish.attachments.length}</span>}
                    </div>
                  </div>
                </div>
                {isCut && !isLast && <div className="wishlist-cut" aria-hidden="true" />}
              </div>
            );
          })}
        </section>

        <section className="wishlist-detail" aria-label={t("许愿详情")} onPaste={(event) => void handlePaste(event)} onDragOver={(event) => event.preventDefault()} onDrop={(event) => void handleDrop(event)}>
          {!selected && <p className="muted">{t("选择左侧的一条许愿查看详情。")}</p>}
          {selected && (
            <>
              <div className="wishlist-detail-head">
                <div>
                  <h2>{selected.title}</h2>
                  <div className="wishlist-row-meta">
                    <span className={`wishlist-chip scope-${selected.scope}`}>{selected.scope}</span>
                    <span className="wishlist-chip">{PRIORITY_LABELS[String(selected.priority)] ?? `P${selected.priority}`}</span>
                    <span className={`wishlist-chip status-${selected.status}`}><StatusIcon status={selected.status} />{selected.status}</span>
                    {selected.claimed_by_model && <span className="wishlist-chip model">{selected.claimed_by_model}</span>}
                    {selected.branch_name && <span className="wishlist-chip mono">{selected.branch_name}</span>}
                    {selected.status === "running" && <span className="wishlist-chip mono">{elapsed(selected.started_at, now)}</span>}
                  </div>
                </div>
                <div className="wishlist-detail-actions">
                  <button type="button" className="button button-small" onClick={() => void openPrompt(selected)}>
                    <Bot size={14} />{t("问 Web AI 完善 Spec")}
                  </button>
                  {selected.status === "running" && (
                    <button type="button" className="button button-small" onClick={() => void apply(api<Snapshot>(`/api/wishes/${selected.id}/release`, { method: "POST" }), t("已释放锁"))}>
                      {t("释放锁")}
                    </button>
                  )}
                  {selected.pr_url && (
                    <a className="button button-small" href={selected.pr_url} target="_blank" rel="noopener noreferrer">{t("查看 PR")}</a>
                  )}
                </div>
              </div>

              {selected.error_log && <p className="wishlist-blocked" role="alert"><TriangleAlert size={14} />{selected.error_log}</p>}

              <div className="wishlist-spec">
                {selected.spec_md ? <Markdown>{selected.spec_md}</Markdown> : <p className="muted">{t("还没有填写 Spec。")}</p>}
              </div>

              <div className="wishlist-attachments">
                <div className="wishlist-attachments-head">
                  <span className="wishlist-label">{t("附件")}</span>
                  <button type="button" className="button button-small" onClick={() => fileInput.current?.click()}>
                    <Paperclip size={13} />{t("上传文件")}
                  </button>
                  <input
                    ref={fileInput}
                    type="file"
                    multiple
                    hidden
                    onChange={(event) => {
                      const files = Array.from(event.target.files ?? []);
                      event.target.value = "";
                      for (const file of files) void apply(uploadAttachment(selected.id, file));
                    }}
                  />
                </div>
                <p className="muted wishlist-attachments-hint">{t("可以直接 Ctrl+V 粘贴截图，或把日志拖进来。")}</p>
                <div className="wishlist-attachment-grid">
                  {selected.attachments.map((item) => (
                    <a key={item.id} className="wishlist-attachment" href={item.url} download={item.filename}>
                      {item.mime_type.startsWith("image/") ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={item.url} alt={item.filename} />
                      ) : (
                        <span className="wishlist-attachment-file"><Paperclip size={14} />{item.filename}</span>
                      )}
                      <span className="wishlist-attachment-meta">
                        {item.filename}<Download size={12} />
                      </span>
                    </a>
                  ))}
                  {!selected.attachments.length && <p className="muted">{t("还没有附件。")}</p>}
                </div>
              </div>
            </>
          )}
        </section>
      </div>

      {isCreating && <NewWishModal
        onClose={() => setIsCreating(false)}
        onCreated={(data) => {
          setSnapshot(data);
          setIsCreating(false);
          const latest = data.wishes.reduce((newest, wish) => (wish.created_at > newest.created_at ? wish : newest), data.wishes[0]);
          setSelectedId(latest?.id ?? "");
        }}
      />}
      {promptWish && <WishPromptModal wish={promptWish} onClose={() => setPromptWish(null)} />}
    </main>
  );
}

function NewWishModal({ onClose, onCreated }: { onClose: () => void; onCreated: (data: Snapshot) => void }) {
  const { t } = useLanguage();
  const [title, setTitle] = useState("");
  const [scope, setScope] = useState<WishScope>("ui");
  const [priority, setPriority] = useState("3");
  const [spec, setSpec] = useState("");
  const [pin, setPin] = useState(false);
  const [target, setTarget] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(status: "draft" | "ready") {
    if (!title.trim()) {
      setError(t("请先填写标题。"));
      return;
    }
    setIsBusy(true);
    setError("");
    try {
      const data = await api<Snapshot>("/api/wishes", {
        method: "POST",
        body: JSON.stringify({
          title: title.trim(),
          spec_md: spec,
          scope,
          priority: Number(priority),
          status,
          pin,
          target_execution: target,
        }),
      });
      toast.success(status === "draft" ? t("已存为草稿") : t("已发布为待认领"));
      onCreated(data);
    } catch (failure) {
      const message = errorMessage(failure);
      setError(message);
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <Modal title={t("新建许愿")} onClose={onClose} isBusy={isBusy}>
      <div className="wishlist-new">
        <label className="form-label">
          {t("标题")}
          <input className="field" value={title} onChange={(event) => setTitle(event.target.value)} placeholder={t("例如：题库页加一个「按模型筛选」下拉")} maxLength={120} />
        </label>
        <div className="wishlist-new-row">
          <label className="form-label">
            {t("范围")}
            <Select value={scope} onValueChange={(value) => setScope(value as WishScope)}>
              <SelectTrigger className="wishlist-select"><SelectValue /></SelectTrigger>
              <SelectContent>
                {SCOPES.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}
              </SelectContent>
            </Select>
          </label>
          <label className="form-label">
            {t("优先级")}
            <Select value={priority} onValueChange={setPriority}>
              <SelectTrigger className="wishlist-select"><SelectValue /></SelectTrigger>
              <SelectContent>
                {["1", "2", "3", "4", "5"].map((item) => <SelectItem key={item} value={item}>{PRIORITY_LABELS[item]}</SelectItem>)}
              </SelectContent>
            </Select>
          </label>
        </div>
        <label className="form-label">
          {t("Spec（Markdown）")}
          <textarea className="field wishlist-spec-input" value={spec} onChange={(event) => setSpec(event.target.value)} placeholder={SPEC_TEMPLATE} rows={10} />
        </label>
        <div className="wishlist-new-actions">
          <button type="button" className="button button-small" onClick={() => setSpec(SPEC_TEMPLATE)}>{t("填入模板")}</button>
          <label className="wishlist-checkbox">
            <input type="checkbox" checked={pin} onChange={(event) => setPin(event.target.checked)} />
            <span>{t("创建后置顶")}</span>
          </label>
          <label className="wishlist-checkbox">
            <input type="checkbox" checked={target} onChange={(event) => setTarget(event.target.checked)} />
            <span>{t("创建后置顶并指定执行")}</span>
          </label>
        </div>
        {error && <p className="wishlist-error" role="alert">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose} disabled={isBusy}>{t("取消")}</button>
          <button type="button" className="button" onClick={() => void submit("draft")} disabled={isBusy}>{t("存为草稿")}</button>
          <button type="button" className="button button-primary" onClick={() => void submit("ready")} disabled={isBusy}>{t("发布为待认领")}</button>
        </div>
      </div>
    </Modal>
  );
}

function WishPromptModal({ wish, onClose }: { wish: { id: string; title: string; prompt: string }; onClose: () => void }) {
  const { t } = useLanguage();
  const [copied, setCopied] = useState(false);

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(wish.prompt);
      setCopied(true);
      toast.success(t("已复制提示词"));
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error(t("复制失败，请手动复制下方提示词。"));
    }
  }

  return (
    <Modal title={t("问 Web AI · 完善 Spec")} onClose={onClose}>
      <div className="doc-webai-modal">
        <p className="muted">{t("复制下面这段提示词，发给任意 Web AI 就能得到更清晰的目标、步骤与验收清单。")}</p>
        <div className="doc-webai-btn-row">
          <button type="button" className="button button-primary" onClick={() => void copyPrompt()}>
            {copied ? <Check size={15} /> : <Copy size={15} />}{t(copied ? "已复制提示词" : "复制提示词")}
          </button>
        </div>
        <details className="doc-webai-prompt-details" open>
          <summary>{t("预览将发送给 Web AI 的完整提示词")}</summary>
          <pre className="doc-webai-prompt-pre">{wish.prompt}</pre>
        </details>
      </div>
    </Modal>
  );
}