"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  ArrowLeft,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  Cpu,
  Download,
  FileText,
  GripVertical,
  Image as ImageIcon,
  Loader2,
  MessageSquarePlus,
  MoreHorizontal,
  Palette,
  Paperclip,
  PenTool,
  Pencil,
  Plus,
  RefreshCw,
  Rocket,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import { triggerCelebration } from "@/lib/visual-assets";
import {
  attachmentSrc,
  fileSize,
  SCOPE_LABELS,
  uploadAttachment,
  type Attachment,
  type Wish,
  type WishlistSnapshot,
  type WishStatus,
} from "@/lib/wishlist-types";
import { useLibraryIdentity } from "./library-provider";
import { WishlistEmptyIllustration } from "./empty-illustrations";
import { DialogLoading } from "./loading-state";
import { MarkdownContent as Markdown } from "./markdown-content";
import { Modal } from "./ui";
import type { PromptWishTarget, WishPromptMode } from "./wish-prompt-modal";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./primitives-overlays";

const WishComposeView = dynamic(
  () => import("./wish-compose-view").then((m) => m.WishComposeView),
  { loading: DialogLoading },
);
const WishImageAnnotatorModal = dynamic(
  () => import("./wish-image-annotator").then((m) => m.WishImageAnnotatorModal),
  { loading: DialogLoading },
);
const WishPromptModal = dynamic(
  () => import("./wish-prompt-modal").then((m) => m.WishPromptModal),
  { loading: DialogLoading },
);

export type { WishlistSnapshot };
type Snapshot = WishlistSnapshot;
const WISHLIST_PREFS_KEY = "torchcode_wishlist_prefs_v1";
const WISHES_PER_PAGE = 12;
const FEEDBACK_STATUS_LABELS: Record<"active" | "resolved" | "canceled", string> = {
  active: "待处理",
  resolved: "已解决",
  canceled: "已取消",
};
const EXECUTION_SUMMARIES: Record<WishStatus, string> = {
  draft: "草稿（暂未提交给 Agent）",
  ready: "等待 Agent 自动认领",
  running: "Agent 正在处理中",
  in_review: "Agent 已自动完成并上线",
  done: "Agent 已自动完成并上线",
  blocked: "需要你补充一点信息",
};
const STATUS_LABELS: Record<WishStatus, string> = {
  draft: "草稿",
  ready: "待认领",
  running: "进行中",
  in_review: "待审查",
  done: "已完成",
  blocked: "已阻塞",
};
const FILTERS = [
  "all",
  "ready",
  "running",
  "done",
] as const;

const PIPELINE_STAGES = [
  { id: "intake", label: "想法入池" },
  { id: "agent", label: "Agent 执行" },
  { id: "verify", label: "门禁实测" },
  { id: "ship", label: "自动上线" },
] as const;

function pipelineStageIndex(status: WishStatus): number {
  if (status === "draft") return 0;
  if (status === "ready") return 1;
  if (status === "running" || status === "blocked") return 1;
  if (status === "in_review") return 2;
  return 4; // done: all 4 stages completed
}

function PipelineStageGlyph({ id, done, active, blocked }: { id: (typeof PIPELINE_STAGES)[number]["id"]; done: boolean; active: boolean; blocked: boolean }) {
  if (done) return <Check size={13} aria-hidden="true" />;
  if (blocked && active) return <TriangleAlert size={13} aria-hidden="true" />;
  if (id === "intake") return <Sparkles size={13} aria-hidden="true" />;
  if (id === "agent") return active ? <Loader2 size={13} className="spin" aria-hidden="true" /> : <Cpu size={13} aria-hidden="true" />;
  if (id === "verify") return <ShieldCheck size={13} aria-hidden="true" />;
  return <Rocket size={13} aria-hidden="true" />;
}

function StatusIcon({ status }: { status: WishStatus }) {
  if (status === "running")
    return <Loader2 size={14} className="spin" aria-hidden="true" />;
  if (status === "in_review") return <Check size={14} aria-hidden="true" />;
  if (status === "done") return <CheckCircle2 size={14} aria-hidden="true" />;
  if (status === "blocked")
    return <TriangleAlert size={14} aria-hidden="true" />;
  return <CircleDashed size={14} aria-hidden="true" />;
}
function elapsed(startedAt: string, now: number) {
  const start = Date.parse(startedAt);
  if (!Number.isFinite(start)) return "—";
  const seconds = Math.max(0, Math.floor((now - start) / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}
function formatWishTime(iso: string, hydrated: boolean) {
  if (!iso) return "";
  if (!hydrated) return iso.slice(0, 10);
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${y}-${m}-${d} ${hh}:${mm}`;
}
function formatWishDateKey(iso: string, hydrated: boolean) {
  if (!iso) return "未分组";
  if (!hydrated) return iso.slice(0, 10);
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
function formatWishClock(iso: string, hydrated: boolean) {
  if (!iso || !hydrated) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}
function MiniPipelineBar({ status, label }: { status: WishStatus; label: string }) {
  const stageIdx = pipelineStageIndex(status);
  const isDone = status === "done";
  const isBlocked = status === "blocked";
  const isRunning = status === "running";
  return (
    <span className="wishlist-mini-pipeline" title={label} aria-label={label}>
      {PIPELINE_STAGES.map((stage, idx) => {
        const done = isDone || idx < stageIdx;
        const active = !isDone && idx === stageIdx;
        const cls = done
          ? "is-done"
          : active
            ? isBlocked
              ? "is-blocked"
              : isRunning
                ? "is-running"
                : "is-active"
            : "";
        return <i key={stage.id} className={`wishlist-mini-seg ${cls}`} />;
      })}
    </span>
  );
}
function sortWishesLatestFirst(wishes: Wish[]) {
  return [...wishes].sort((a, b) => {
    const timeDiff = (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0);
    return timeDiff !== 0 ? timeDiff : b.rank - a.rank;
  });
}

export function WishlistBoard({
  initialSnapshot,
}: {
  initialSnapshot: Snapshot | null;
}) {
  const { t, locale } = useLanguage();
  const { account } = useLibraryIdentity();
  const canEdit = !account || account.role === "owner";
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [sortMode, setSortMode] = useState<"latest" | "queue">("latest");
  const [selectedId, setSelectedId] = useState(() => {
    if (!initialSnapshot?.wishes.length) return "";
    return sortWishesLatestFirst(initialSnapshot.wishes)[0]?.id ?? "";
  });
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("all");
  const prefsHydrated = useRef(false);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      try {
        const raw = localStorage.getItem(WISHLIST_PREFS_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as { sortMode?: string; filter?: string };
          if (parsed.sortMode === "latest" || parsed.sortMode === "queue") {
            setSortMode(parsed.sortMode);
          }
          if (parsed.filter && (FILTERS as readonly string[]).includes(parsed.filter)) {
            setFilter(parsed.filter as (typeof FILTERS)[number]);
          }
        }
      } catch { /* ignore storage errors */ }
      prefsHydrated.current = true;
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!prefsHydrated.current) return;
    try {
      localStorage.setItem(WISHLIST_PREFS_KEY, JSON.stringify({ sortMode, filter }));
    } catch { /* ignore storage errors */ }
  }, [sortMode, filter]);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(!initialSnapshot);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const mutation = useRef(false);
  const generation = useRef(0);
  const [viewMode, setViewMode] = useState<"list" | "detail" | "compose">("list");
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [promptWish, setPromptWish] = useState<PromptWishTarget | null>(null);
  const [preview, setPreview] = useState<Attachment | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{
    wishId: string;
    title: string;
    attachment?: Attachment;
  } | null>(null);
  const [dragId, setDragId] = useState("");
  const [dropId, setDropId] = useState("");
  const [now, setNow] = useState(0);
  const [quotaDraft, setQuotaDraft] = useState<string | null>(null);
  const [editingId, setEditingId] = useState("");
  const [specDraft, setSpecDraft] = useState("");
  const [editingTitleId, setEditingTitleId] = useState("");
  const [titleDraft, setTitleDraft] = useState("");
  const [feedbackDraft, setFeedbackDraft] = useState("");
  const [feedbackFiles, setFeedbackFiles] = useState<File[]>([]);
  const [editingFeedbackId, setEditingFeedbackId] = useState("");
  const [editingFeedbackDraft, setEditingFeedbackDraft] = useState("");
  const [attachTargetFeedbackId, setAttachTargetFeedbackId] = useState("");
  const [detailSelection, setDetailSelection] = useState<{
    text: string;
    x: number;
    y: number;
    feedbackId?: string;
    roundNo?: number;
  } | null>(null);
  const detailBodyRef = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const pageRef = useRef<HTMLElement>(null);
  const feedbackFileInput = useRef<HTMLInputElement>(null);
  const timelineFileInput = useRef<HTMLInputElement>(null);
  const selected =
    snapshot?.wishes.find((wish) => wish.id === selectedId) ?? null;
  const config = snapshot?.config;
  const telemetry = snapshot?.telemetry;
  const orderedWishes = snapshot
    ? sortMode === "latest"
      ? sortWishesLatestFirst(snapshot.wishes)
      : snapshot.wishes
    : [];
  const visible = orderedWishes.filter(
    (wish) =>
      (filter === "all" || wish.status === filter) &&
      `${wish.title} ${wish.scope} ${SCOPE_LABELS[wish.scope]} ${wish.claimed_by_model}`
        .toLocaleLowerCase()
        .includes(query.toLocaleLowerCase()),
  );
  const pageCount = Math.max(1, Math.ceil(visible.length / WISHES_PER_PAGE));
  const currentPage = Math.min(page, pageCount);
  const pagedVisible = visible.slice((currentPage - 1) * WISHES_PER_PAGE, currentPage * WISHES_PER_PAGE);
  const groupedVisible = pagedVisible.reduce<{ dateKey: string; items: Wish[] }[]>((acc, wish) => {
    const dateKey = sortMode === "queue"
      ? t("按队列消费顺序")
      : formatWishDateKey(wish.created_at, now > 0);
    const last = acc[acc.length - 1];
    if (last && last.dateKey === dateKey) {
      last.items.push(wish);
    } else {
      acc.push({ dateKey, items: [wish] });
    }
    return acc;
  }, []);
  const selectedVisibleIndex = selected ? visible.findIndex((w) => w.id === selected.id) : -1;
  const prevWish = selectedVisibleIndex > 0 ? visible[selectedVisibleIndex - 1] : null;
  const nextWish =
    selectedVisibleIndex >= 0 && selectedVisibleIndex < visible.length - 1
      ? visible[selectedVisibleIndex + 1]
      : null;

  useEffect(() => {
    pageRef.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [viewMode, selectedId]);

  useEffect(() => {
    if (viewMode !== "detail") return;
    const clearSelection = () => setDetailSelection(null);
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest(".wishlist-selection-toolbar")) return;
      setDetailSelection(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDetailSelection(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", clearSelection);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", clearSelection);
    };
  }, [viewMode, selectedId]);

  function handleDetailSelectionCapture() {
    const root = detailBodyRef.current;
    if (!root) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      setDetailSelection(null);
      return;
    }
    const text = sel.toString().replace(/\s+/g, " ").trim();
    if (text.length < 2 || text.length > 2400) {
      setDetailSelection(null);
      return;
    }
    const range = sel.getRangeAt(0);
    const anchorEl =
      range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
        ? (range.commonAncestorContainer as HTMLElement)
        : range.commonAncestorContainer.parentElement;
    if (!anchorEl || !root.contains(anchorEl) || anchorEl.closest("textarea, input, button")) {
      setDetailSelection(null);
      return;
    }
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setDetailSelection(null);
      return;
    }
    const roundHost = anchorEl.closest<HTMLElement>("[data-feedback-id]");
    const feedbackId = roundHost?.dataset.feedbackId || undefined;
    const roundNo = roundHost?.dataset.roundNo ? Number(roundHost.dataset.roundNo) : undefined;
    const x = Math.min(Math.max(rect.left + rect.width / 2, 110), window.innerWidth - 110);
    const y = Math.min(rect.bottom + 8, window.innerHeight - 54);
    setDetailSelection({ text, x, y, feedbackId, roundNo });
  }

  function openWishDetail(id: string) {
    setSelectedId(id);
    setEditingId("");
    setEditingTitleId("");
    setFeedbackOpen(false);
    setViewMode("detail");
  }

  const load = useCallback(async (manual = false) => {
    if (mutation.current) return;
    const request = ++generation.current;
    if (manual) setIsRefreshing(true);
    try {
      const data = await api<Snapshot>("/wishes", { cache: "no-store" });
      if (request !== generation.current) return;
      setSnapshot(data);
      setError("");
      setSelectedId((current) =>
        data.wishes.some((wish) => wish.id === current)
          ? current
          : (sortWishesLatestFirst(data.wishes)[0]?.id ?? ""),
      );
    } catch (failure) {
      if (request === generation.current) setError(errorMessage(failure));
    } finally {
      if (request === generation.current) {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    }
  }, []);
  useEffect(() => {
    try {
      const savedPipe = localStorage.getItem("torchcode_pipeline_visual");
      if (savedPipe) document.documentElement.style.setProperty("--tc-pipeline-visual", `url("${savedPipe}")`);
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void load();
    });
    const onVisible = () => {
      if (!document.hidden) void load();
    };
    const refresh = window.setInterval(onVisible, 15000);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      window.clearInterval(refresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);
  const hasRunningWishes = Boolean(snapshot?.wishes.some((wish) => wish.status === "running"));
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) setNow(Date.now());
    });
    if (!hasRunningWishes) return () => { active = false; };
    const tick = () => {
      if (!document.hidden) setNow(Date.now());
    };
    const timer = window.setInterval(tick, 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [hasRunningWishes]);

  async function apply(operation: () => Promise<Snapshot>) {
    if (mutation.current || !canEdit) return false;
    mutation.current = true;
    generation.current += 1;
    setIsBusy(true);
    try {
      const data = await operation();
      setSnapshot(data);
      setSelectedId((current) =>
        data.wishes.some((wish) => wish.id === current)
          ? current
          : (sortWishesLatestFirst(data.wishes)[0]?.id ?? ""),
      );
      setError("");
      return true;
    } catch (failure) {
      setError(errorMessage(failure));
      return false;
    } finally {
      mutation.current = false;
      setIsBusy(false);
    }
  }
  async function confirmDelete() {
    if (!deleteTarget) return;
    const path = deleteTarget.attachment
      ? `/wishes/${deleteTarget.wishId}/attachments/${deleteTarget.attachment.id}`
      : `/wishes/${deleteTarget.wishId}`;
    const removed = await apply(() =>
      api<Snapshot>(path, { method: "DELETE" }),
    );
    if (!removed) return;
    setPreview(null);
    const deletedWholeWish = !deleteTarget.attachment;
    setDeleteTarget(null);
    if (deletedWholeWish) setViewMode("list");
    toast.success(t(deletedWholeWish ? "许愿已删除" : "附件已删除"));
  }
  function patchConfig(body: Record<string, unknown>) {
    void apply(() =>
      api<Snapshot>("/wishes/config", {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    );
  }
  async function uploadFiles(files: File[], feedbackId: string = "") {
    if (!selected || !files.length) return;
    const wishId = selected.id;
    await apply(async () => {
      let result: Snapshot | null = null;
      for (const file of files) {
        result = await uploadAttachment(wishId, file, feedbackId);
        setSnapshot(result);
      }
      return result!;
    });
  }
  async function reorder(sourceId: string, targetId: string) {
    if (!snapshot || sourceId === targetId) return;
    const ids = snapshot.wishes.map((wish) => wish.id);
    const from = ids.indexOf(sourceId);
    const to = ids.indexOf(targetId);
    if (from < 0 || to < 0) return;
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    await apply(() =>
      api<Snapshot>("/wishes/reorder", {
        method: "POST",
        body: JSON.stringify({ ids }),
      }),
    );
  }
  async function saveTitle(wish: Wish) {
    const trimmed = titleDraft.trim();
    if (!trimmed) {
      setError(t("请先填写标题。"));
      return;
    }
    if (trimmed === wish.title) {
      setEditingTitleId("");
      return;
    }
    const saved = await apply(() =>
      api<Snapshot>(`/wishes/${wish.id}`, {
        method: "PATCH",
        body: JSON.stringify({ title: trimmed }),
      }),
    );
    if (saved) {
      setEditingTitleId("");
      toast.success(t("标题已更新"));
    }
  }
  async function saveAnnotatedAttachment(wishId: string, item: Attachment, blob: Blob) {
    const ok = await apply(() =>
      api<Snapshot>(`/wishes/${wishId}/attachments/${item.id}`, {
        method: "PUT",
        body: blob,
        headers: { "Content-Type": "image/png" },
      }),
    );
    if (ok) {
      setPreview(null);
    }
    return ok;
  }
  async function submitFeedback(wish: Wish) {
    const trimmed = feedbackDraft.trim();
    if (!trimmed) {
      setError(t("请先写下你的体验感受。"));
      return;
    }
    const pendingImages = [...feedbackFiles];
    const saved = await apply(async () => {
      let result = await api<Snapshot>(`/wishes/${wish.id}/feedback`, {
        method: "POST",
        body: JSON.stringify({ feel: trimmed, reopen: true }),
      });
      const fbId = result.created_feedback_id || "";
      if (fbId && pendingImages.length) {
        for (const file of pendingImages) {
          result = await uploadAttachment(wish.id, file, fbId);
          setSnapshot(result);
        }
      }
      return result;
    });
    if (saved) {
      setFeedbackDraft("");
      setFeedbackFiles([]);
      setFeedbackOpen(false);
      triggerCelebration();
      toast.success(t("已提交体验反馈，已重新排入队列等待 Agent 优化"));
    }
  }
  async function saveEditedFeedback(wish: Wish, feedbackId: string) {
    const trimmed = editingFeedbackDraft.trim();
    if (!trimmed) {
      setError(t("反馈内容不能为空。"));
      return;
    }
    const saved = await apply(() =>
      api<Snapshot>(`/wishes/${wish.id}/feedback/${feedbackId}`, {
        method: "PATCH",
        body: JSON.stringify({ feel: trimmed }),
      }),
    );
    if (saved) {
      setEditingFeedbackId("");
      setEditingFeedbackDraft("");
      toast.success(t("已更新当前体验反馈"));
    }
  }
  async function cancelFeedback(wish: Wish) {
    const canceled = await apply(() =>
      api<Snapshot>(`/wishes/${wish.id}/cancel-feedback`, {
        method: "POST",
      }),
    );
    if (canceled) {
      toast.success(t("已取消本次体验反馈"));
    }
  }
  async function withdrawToDraft(wish: Wish) {
    const withdrawn = await apply(() =>
      api<Snapshot>(`/wishes/${wish.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "draft" }),
      }),
    );
    if (withdrawn) {
      toast.success(t("已取消提交，退回草稿"));
    }
  }
  async function openPrompt(
    wish: Wish,
    options?: {
      mode?: WishPromptMode;
      feedbackId?: string;
      roundNo?: number;
      selection?: string;
      draftFeedback?: string;
      fromFeedbackComposer?: boolean;
    },
  ) {
    try {
      const mode: WishPromptMode = options?.mode ?? "refine";
      const apiMode = mode === "refine" ? "refine" : "explain";
      const effectiveDraft =
        apiMode === "refine"
          ? options?.draftFeedback !== undefined
            ? options.draftFeedback
            : feedbackOpen && feedbackDraft.trim()
              ? feedbackDraft
              : ""
          : "";
      const params = new URLSearchParams();
      params.set("mode", apiMode);
      params.set("locale", locale);
      if (effectiveDraft.trim()) {
        params.set("draft_feedback", effectiveDraft.trim().slice(0, 3500));
      }
      if (options?.feedbackId) {
        params.set("feedback_id", options.feedbackId);
      }
      if (options?.selection?.trim()) {
        params.set("selection", options.selection.trim().slice(0, 2800));
      }
      const data = await api<{ prompt: string }>(`/wishes/${wish.id}/prompt?${params.toString()}`);
      const seen = new Set<string>();
      const allImages: Attachment[] = [];
      for (const att of [
        ...(wish.attachments ?? []),
        ...(wish.feedbacks ?? []).flatMap((fb) => fb.attachments ?? []),
      ]) {
        if (att.mime_type?.startsWith("image/") && !seen.has(att.id)) {
          seen.add(att.id);
          allImages.push(att);
        }
      }
      const activeFb = [...(wish.feedbacks ?? [])].reverse().find((fb) => fb.status === "active");
      setDetailSelection(null);
      setPromptWish({
        id: wish.id,
        title: wish.title,
        prompt: data.prompt,
        images: allImages,
        mode,
        feedbackId: options?.feedbackId,
        roundNo: options?.roundNo,
        selection: options?.selection?.trim(),
        draftFeedback: effectiveDraft.trim(),
        activeFeedbackId: activeFb?.id,
        fromFeedbackComposer: Boolean(options?.fromFeedbackComposer),
      });
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  return (
    <main className="wishlist-page" ref={pageRef}>
      <div className="wishlist-shell">
      {viewMode !== "compose" && (
      <div className="wishlist-toolbar">
        <div className="wishlist-heading">
          <h1>{t("许愿池")}</h1>
          <p>
            {t("你只需说想法、贴截图并给体验反馈；代码、测试与上线全由 Agent 自动完成")}
          </p>
        </div>
        <div className="wishlist-toolbar-actions">
          {config && (
            <div
              className={`wishlist-quota-stepper ${config.auto_consume && config.consume_top_n > 0 ? "is-active" : ""}`}
              aria-label={t("Agent 消费额度")}
            >
              <i
                className={`wishlist-dot ${config.auto_consume && config.consume_top_n > 0 ? "mint" : ""}`}
                aria-hidden="true"
              />
              <span>{t("允许消费前")}</span>
              <button
                type="button"
                className="wishlist-quota-step-btn"
                aria-label={t("减少允许消费位数")}
                disabled={!canEdit || isBusy || (!config.auto_consume && config.consume_top_n === 0)}
                onClick={() => {
                  const current = config.auto_consume ? config.consume_top_n : 0;
                  const next = Math.max(0, current - 1);
                  setQuotaDraft(null);
                  void patchConfig({
                    auto_consume: next > 0,
                    consume_top_n: next,
                    clear_target: true,
                  });
                }}
              >
                −
              </button>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                className="wishlist-quota-input"
                aria-label={t("允许消费位数")}
                disabled={!canEdit || isBusy}
                value={quotaDraft ?? String(config.auto_consume ? config.consume_top_n : 0)}
                onFocus={(event) => {
                  const cur = String(config.auto_consume ? config.consume_top_n : 0);
                  setQuotaDraft(cur);
                  event.currentTarget.select();
                }}
                onChange={(event) => {
                  const raw = event.target.value.replace(/[^0-9]/g, "").slice(0, 2);
                  setQuotaDraft(raw);
                }}
                onBlur={() => {
                  if (quotaDraft === null) return;
                  const current = config.auto_consume ? config.consume_top_n : 0;
                  const parsed = quotaDraft === "" ? 0 : Math.min(50, Math.max(0, Number.parseInt(quotaDraft, 10) || 0));
                  setQuotaDraft(null);
                  if (parsed !== current || (parsed > 0 && !config.auto_consume) || (parsed === 0 && config.auto_consume)) {
                    void patchConfig({
                      auto_consume: parsed > 0,
                      consume_top_n: parsed,
                      clear_target: true,
                    });
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.currentTarget.blur();
                  } else if (event.key === "Escape") {
                    setQuotaDraft(null);
                    event.currentTarget.blur();
                  } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                    event.preventDefault();
                    const base = quotaDraft !== null && quotaDraft !== ""
                      ? Number.parseInt(quotaDraft, 10) || 0
                      : (config.auto_consume ? config.consume_top_n : 0);
                    const next = Math.min(50, Math.max(0, base + (event.key === "ArrowUp" ? 1 : -1)));
                    setQuotaDraft(String(next));
                  }
                }}
              />
              <button
                type="button"
                className="wishlist-quota-step-btn"
                aria-label={t("增加允许消费位数")}
                disabled={!canEdit || isBusy || (config.auto_consume && config.consume_top_n >= 50)}
                onClick={() => {
                  const current = config.auto_consume ? config.consume_top_n : 0;
                  const next = Math.min(50, current + 1);
                  setQuotaDraft(null);
                  void patchConfig({
                    auto_consume: true,
                    consume_top_n: next,
                    clear_target: true,
                  });
                }}
              >
                +
              </button>
              <span>{t("位")}</span>
              <span className="wishlist-quota-hint">
                {config.auto_consume && config.consume_top_n > 0
                  ? t("0 = 暂停")
                  : t("已暂停")}
              </span>
            </div>
          )}
          <Link
            className="button"
            href="/visual-assets"
          >
            <ImageIcon size={14} />
            {t("视觉资产")}
          </Link>
          {canEdit && (
            <button
              type="button"
              className={snapshot?.wishes.length ? "button button-primary" : "button"}
              onClick={() => setViewMode("compose")}
            >
              <Plus size={14} />
              {t("新建许愿")}
            </button>
          )}
        </div>
      </div>
      )}
      {error && (
        <div className="wishlist-error" role="alert">
          {error}
          <button className="text-button" onClick={() => void load()}>
            {t("重试")}
          </button>
        </div>
      )}

      {/* VIEW 3: Distraction-Free Compose Space */}
      {viewMode === "compose" ? (
        <WishComposeView
          onCancel={() => setViewMode("list")}
          onCreated={(data) => {
            generation.current += 1;
            setSnapshot(data);
            setFilter("all");
            setQuery("");
            const newId = data.created_wish_id ?? data.wishes[0]?.id ?? "";
            setSelectedId(newId);
            setViewMode(newId ? "detail" : "list");
            triggerCelebration();
          }}
        />
      ) : viewMode === "list" || !selected ? (
        /* VIEW 1: GitHub Commits-Style Full-Width List */
        <section className="wishlist-list-view" aria-label={t("许愿队列")}>
          <div className="wishlist-list-toolbar">
            <div
              className="wishlist-filters"
              role="tablist"
              aria-label={t("许愿状态")}
            >
              {FILTERS.map((status) => (
                <button
                  key={status}
                  type="button"
                  role="tab"
                  aria-selected={filter === status}
                  className={filter === status ? "is-active" : ""}
                  onClick={() => { setFilter(status); setPage(1); }}
                >
                  {t(status === "all" ? "全部" : STATUS_LABELS[status])}
                  <span>
                    {status === "all"
                      ? (telemetry?.total ?? 0)
                      : (telemetry?.[status] ?? 0)}
                  </span>
                </button>
              ))}
            </div>
            <div className="wishlist-list-toolbar-right">
              <label className="wishlist-search">
                <Search size={13} />
                <input
                  aria-label={t("搜索许愿标题或模块…")}
                  placeholder={t("搜索许愿标题或模块…")}
                  value={query}
                  onChange={(event) => { setQuery(event.target.value); setPage(1); }}
                />
              </label>
              <button
                type="button"
                className="wishlist-sort-toggle"
                aria-label={t("排序切换")}
                onClick={() =>
                  { setSortMode((mode) => (mode === "latest" ? "queue" : "latest")); setPage(1); }
                }
              >
                {t(sortMode === "latest" ? "最新优先" : "队列顺序")}
              </button>
              <button
                type="button"
                className="icon-button wishlist-refresh"
                aria-label={t("刷新许愿池")}
                onClick={() => void load(true)}
                disabled={isBusy || isRefreshing}
              >
                <RefreshCw size={13} className={isRefreshing ? "spin" : ""} />
              </button>
            </div>
          </div>

          <div className="wishlist-commit-feed" aria-busy={isLoading || isBusy}>
            {isLoading && (
              <p className="wishlist-empty">{t("正在加载许愿池…")}</p>
            )}
            {!isLoading && !visible.length && (
              snapshot?.wishes.length ? (
                <p className="wishlist-empty" role="status">{t("没有匹配的许愿。")}</p>
              ) : (
                <div className="tc-empty-card" role="status">
                  <WishlistEmptyIllustration />
                  <h2>{t("还没有许愿")}</h2>
                  <p>{t("写下你的想法、贴上截图或记录体验反馈，交给 Agent 自动实现并验证。")}</p>
                  {canEdit && (
                    <div className="tc-empty-card-actions">
                      <button
                        type="button"
                        className="button button-primary"
                        onClick={() => setViewMode("compose")}
                      >
                        <Plus size={14} />
                        {t("新建第一条许愿")}
                      </button>
                    </div>
                  )}
                </div>
              )
            )}
            {groupedVisible.map((group) => (
              <div key={group.dateKey} className="wishlist-date-section">
                <div className="wishlist-date-heading">
                  <Calendar size={13} aria-hidden="true" />
                  <span>{group.dateKey}</span>
                  <small>{t("{0} 条", group.items.length)}</small>
                </div>
                <div className="wishlist-commit-group">
                  {group.items.map((wish) => (
                    <div key={wish.id}>
                      <div
                        className={`wishlist-commit-row${wish.id === dropId ? " is-drop-target" : ""}`}
                        onDragOver={(event) => {
                          if (dragId) {
                            event.preventDefault();
                            setDropId(wish.id);
                          }
                        }}
                        onDrop={(event) => {
                          if (dragId) {
                            event.preventDefault();
                            void reorder(dragId, wish.id);
                            setDragId("");
                            setDropId("");
                          }
                        }}
                      >
                        <button
                          type="button"
                          className="wishlist-grip"
                          aria-label={t("拖动排序")}
                          disabled={!canEdit || isBusy}
                          draggable={canEdit && !isBusy}
                          onDragStart={(event) => {
                            event.dataTransfer.setData("text/plain", wish.id);
                            setDragId(wish.id);
                          }}
                          onDragEnd={() => {
                            setDragId("");
                            setDropId("");
                          }}
                          onKeyDown={(event) => {
                            if (
                              !event.altKey ||
                              !snapshot ||
                              !["ArrowUp", "ArrowDown"].includes(event.key)
                            )
                              return;
                            event.preventDefault();
                            const index = snapshot.wishes.findIndex(
                              (item) => item.id === wish.id,
                            );
                            const target =
                              snapshot.wishes[
                                index + (event.key === "ArrowUp" ? -1 : 1)
                              ];
                            if (target) void reorder(wish.id, target.id);
                          }}
                        >
                          <GripVertical size={13} />
                        </button>
                        <span className={`wishlist-status status-${wish.status}`}>
                          <StatusIcon status={wish.status} />
                        </span>
                        <button
                          type="button"
                          className="wishlist-commit-main"
                          onClick={() => openWishDetail(wish.id)}
                        >
                          <span className="wishlist-commit-title">{wish.title}</span>
                          <span className="wishlist-commit-sub">
                            {wish.claimed_by_model && (
                              <span className="wishlist-chip model">{wish.claimed_by_model}</span>
                            )}
                            {wish.attachments.length > 0 && (
                              <span className="wishlist-commit-att">
                                <Paperclip size={11} />
                                {wish.attachments.length}
                              </span>
                            )}
                            {wish.pr_url && (
                              <span className="wishlist-pr">
                                PR #{wish.pr_url.split("/").pop()}
                              </span>
                            )}
                          </span>
                        </button>
                        <div className="wishlist-commit-right">
                          <MiniPipelineBar
                            status={wish.status}
                            label={t(EXECUTION_SUMMARIES[wish.status])}
                          />
                          <span className={`wishlist-state status-${wish.status}`}>
                            {t(STATUS_LABELS[wish.status])}
                            {wish.status === "running" && now > 0
                              ? ` · ${elapsed(wish.started_at, now)}`
                              : ""}
                          </span>
                          <span className={`wishlist-chip wishlist-scope scope-${wish.scope}`}>
                            {t(SCOPE_LABELS[wish.scope])}
                          </span>
                          {wish.created_at && (
                            <time className="wishlist-row-time" dateTime={wish.created_at}>
                              {formatWishClock(wish.created_at, now > 0) || wish.created_at.slice(5, 10)}
                            </time>
                          )}
                          <ChevronRight size={14} className="wishlist-commit-chevron" aria-hidden="true" />
                        </div>
                      </div>
                      {sortMode === "queue" && snapshot?.window_rank === wish.rank && (
                        <div className="wishlist-cut">
                          <span>{t("本次消费截止")}</span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
            {visible.length > WISHES_PER_PAGE && (
              <nav className="wishlist-pager" aria-label={t("许愿分页")}>
                <button
                  type="button"
                  className="button button-small"
                  disabled={currentPage <= 1}
                  onClick={() => setPage(currentPage - 1)}
                >
                  <ChevronLeft size={13} />
                  {t("上一页")}
                </button>
                <span className="wishlist-pager-pages">
                  {Array.from({ length: pageCount }, (_, i) => i + 1).map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={n === currentPage ? "is-active" : ""}
                      aria-current={n === currentPage ? "page" : undefined}
                      onClick={() => setPage(n)}
                    >
                      {n}
                    </button>
                  ))}
                </span>
                <span className="wishlist-pager-count">
                  {t("共 {0} 条", visible.length)}
                </span>
                <button
                  type="button"
                  className="button button-small"
                  disabled={currentPage >= pageCount}
                  onClick={() => setPage(currentPage + 1)}
                >
                  {t("下一页")}
                  <ChevronRight size={13} />
                </button>
              </nav>
            )}
          </div>
        </section>
      ) : (
        /* VIEW 2: Calm Read-First Detail View */
        <section
          className="wishlist-detail-view"
          aria-label={t("许愿详情")}
          onPaste={(event) => {
            if (!canEdit || isBusy) return;
            const targetEl = event.target as HTMLElement | null;
            if (targetEl?.closest(".wishlist-feedback-card, .wishlist-feedback-entry")) {
              return;
            }
            const files = Array.from(event.clipboardData.items)
              .filter((item) => item.type.startsWith("image/"))
              .map((item) => item.getAsFile())
              .filter((file): file is File => Boolean(file));
            if (files.length) {
              event.preventDefault();
              void uploadFiles(files);
            }
          }}
          onDragOver={(event) => {
            if (canEdit && event.dataTransfer.types.includes("Files"))
              event.preventDefault();
          }}
          onDrop={(event) => {
            if (!canEdit || isBusy || !event.dataTransfer.files.length) return;
            event.preventDefault();
            void uploadFiles(Array.from(event.dataTransfer.files));
          }}
        >
          <div className="wishlist-detail-nav">
            <button
              type="button"
              className="button button-small"
              onClick={() => setViewMode("list")}
            >
              <ArrowLeft size={14} />
              {t("返回许愿列表")}
            </button>
            <div className="wishlist-detail-pager">
              {selectedVisibleIndex >= 0 && (
                <span className="wishlist-detail-counter">
                  {selectedVisibleIndex + 1} / {visible.length}
                </span>
              )}
              <button
                type="button"
                className="button button-small"
                disabled={!prevWish}
                onClick={() => prevWish && openWishDetail(prevWish.id)}
                aria-label={t("上一条许愿")}
              >
                <ChevronLeft size={14} />
                {t("上一条")}
              </button>
              <button
                type="button"
                className="button button-small"
                disabled={!nextWish}
                onClick={() => nextWish && openWishDetail(nextWish.id)}
                aria-label={t("下一条许愿")}
              >
                {t("下一条")}
                <ChevronRight size={14} />
              </button>
            </div>
          </div>

          <div className="wishlist-detail-surface">
            <header className="wishlist-detail-head">
              <div className="wishlist-detail-title-col">
                {editingTitleId === selected.id ? (
                  <div className="wishlist-title-editor">
                    <input
                      className="field wishlist-title-input"
                      aria-label={t("编辑许愿标题")}
                      value={titleDraft}
                      maxLength={120}
                      autoFocus
                      onChange={(event) => setTitleDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          void saveTitle(selected);
                        } else if (event.key === "Escape") {
                          setEditingTitleId("");
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="button button-small button-primary"
                      disabled={isBusy}
                      aria-label={t("保存标题")}
                      onClick={() => void saveTitle(selected)}
                    >
                      <Check size={14} />
                    </button>
                    <button
                      type="button"
                      className="button button-small"
                      disabled={isBusy}
                      aria-label={t("取消")}
                      onClick={() => setEditingTitleId("")}
                    >
                      <X size={14} />
                    </button>
                  </div>
                ) : (
                  <div className="wishlist-title-row">
                    <h2
                      onDoubleClick={() => {
                        if (!canEdit) return;
                        setEditingTitleId(selected.id);
                        setTitleDraft(selected.title);
                      }}
                    >
                      {selected.title}
                    </h2>
                  </div>
                )}
                <div className="wishlist-row-meta">
                  <span className={`wishlist-chip wishlist-scope scope-${selected.scope}`}>
                    {t(SCOPE_LABELS[selected.scope])}
                  </span>
                  <span className={`wishlist-state status-${selected.status}`}>
                    <StatusIcon status={selected.status} />
                    {t(STATUS_LABELS[selected.status])}
                    {selected.claimed_by_model ? ` · ${selected.claimed_by_model}` : ""}
                  </span>
                  {selected.created_at && (
                    <time className="wishlist-row-time" dateTime={selected.created_at}>
                      {t("创建于 {0}", formatWishTime(selected.created_at, now > 0))}
                    </time>
                  )}
                </div>
              </div>
              <div className="wishlist-detail-actions">
                <button
                  type="button"
                  className="button button-small wishlist-ai-btn"
                  onClick={() => void openPrompt(selected)}
                >
                  <Sparkles size={13} />
                  {t("问 Web AI 完善想法")}
                </button>
                {canEdit && selected.status === "draft" && (
                  <button
                    type="button"
                    className="button button-small button-primary"
                    disabled={isBusy}
                    onClick={() =>
                      void apply(() =>
                        api<Snapshot>(`/wishes/${selected.id}`, {
                          method: "PATCH",
                          body: JSON.stringify({ status: "ready" }),
                        }),
                      )
                    }
                  >
                    {t("提交给 Agent")}
                  </button>
                )}
                {canEdit && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={t("更多操作")}
                        disabled={isBusy}
                      >
                        <MoreHorizontal size={16} />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        onSelect={() => {
                          setEditingTitleId(selected.id);
                          setTitleDraft(selected.title);
                        }}
                      >
                        <Pencil size={14} />
                        <span>{t("修改标题")}</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => {
                          setEditingId(selected.id);
                          setSpecDraft(selected.spec_md);
                        }}
                      >
                        <FileText size={14} />
                        <span>{t("编辑需求说明")}</span>
                      </DropdownMenuItem>
                      {selected.status === "ready" && (
                        <DropdownMenuItem
                          onSelect={() =>
                            (selected.feedbacks?.some((fb) => fb.status === "active") ||
                              selected.spec_md.includes("## 体验反馈（"))
                              ? void cancelFeedback(selected)
                              : void withdrawToDraft(selected)
                          }
                        >
                          <RotateCcw size={14} />
                          <span>
                            {t(
                              selected.feedbacks?.some((fb) => fb.status === "active") ||
                                selected.spec_md.includes("## 体验反馈（")
                                ? "取消体验反馈"
                                : "取消需求",
                            )}
                          </span>
                        </DropdownMenuItem>
                      )}
                      {selected.status === "running" && (
                        <DropdownMenuItem
                          onSelect={() =>
                            void apply(() =>
                              api<Snapshot>(`/wishes/${selected.id}/release`, {
                                method: "POST",
                              }),
                            )
                          }
                        >
                          <RotateCcw size={14} />
                          <span>{t("释放锁")}</span>
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        className="is-danger"
                        onSelect={() => {
                          setError("");
                          setDeleteTarget({
                            wishId: selected.id,
                            title: selected.title,
                          });
                        }}
                      >
                        <Trash2 size={14} />
                        <span>{t("删除许愿")}</span>
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            </header>

            <div
              className="wishlist-detail-body"
              ref={detailBodyRef}
              onPointerUp={handleDetailSelectionCapture}
            >
              {(() => {
                const stageIdx = pipelineStageIndex(selected.status);
                const isBlocked = selected.status === "blocked";
                const isRunning = selected.status === "running";
                const isDone = selected.status === "done";
                return (
                  <section
                    className={`wishlist-pipeline status-${selected.status}`}
                    aria-label={t("全链路自动化流水线")}
                  >
                    <div className="wishlist-pipeline-top">
                      <div className="wishlist-pipeline-summary">
                        <span className={`wishlist-pipeline-dot status-${selected.status}`} aria-hidden="true" />
                        <strong>{t(EXECUTION_SUMMARIES[selected.status])}</strong>
                        {selected.claimed_by_model && (
                          <span className="wishlist-chip model">
                            {selected.claimed_by_model}
                          </span>
                        )}
                      </div>
                      <div className="wishlist-pipeline-meta">
                        {isRunning && now > 0 && (
                          <time className="wishlist-pipeline-timer">{elapsed(selected.started_at, now)}</time>
                        )}
                        {selected.pr_url && (
                          <a
                            href={selected.pr_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="wishlist-pipeline-pr"
                          >
                            {t("查看 PR")} ↗
                          </a>
                        )}
                      </div>
                    </div>
                    <ol className="wishlist-pipeline-track">
                      {PIPELINE_STAGES.map((stage, idx) => {
                        const stepDone = isDone || idx < stageIdx;
                        const stepActive = !isDone && idx === stageIdx;
                        const stateClass = stepDone
                          ? "is-done"
                          : stepActive
                            ? isBlocked
                              ? "is-blocked"
                              : isRunning
                                ? "is-running"
                                : "is-active"
                            : "is-pending";
                        return (
                          <li key={stage.id} className={`wishlist-pipeline-step ${stateClass}`}>
                            <span className="wishlist-pipeline-node" aria-hidden="true">
                              <PipelineStageGlyph
                                id={stage.id}
                                done={stepDone}
                                active={stepActive && (isRunning || isBlocked)}
                                blocked={isBlocked}
                              />
                            </span>
                            <span className="wishlist-pipeline-label">{t(stage.label)}</span>
                          </li>
                        );
                      })}
                    </ol>
                  </section>
                );
              })()}
              {selected.error_log && (
                <p className="wishlist-blocked" role="alert">
                  <TriangleAlert size={14} />
                  {selected.error_log}
                </p>
              )}
              {(() => {
                const trimmedNotes = selected.notes.trim();
                if (!trimmedNotes) return null;
                const feedbackList = selected.feedbacks ?? [];
                const hasAnyRoundReply = feedbackList.some((item) => Boolean(item.agent_reply));
                const hasLegacyResolvedFallback =
                  !hasAnyRoundReply && feedbackList.some((item) => item.status === "resolved");
                const notesDuplicatesFeedback =
                  hasLegacyResolvedFallback ||
                  feedbackList.some((item) => (item.agent_reply || "").trim() === trimmedNotes);
                if (notesDuplicatesFeedback) return null;
                return (
                  <div className="wishlist-delivery-box">
                    <div className="wishlist-delivery-head">
                      <span className="wishlist-label">
                        {t(feedbackList.length > 0 ? "首轮交付说明" : "Agent 交付说明")}
                      </span>
                      <span className="wishlist-explain-inline-actions">
                        <button
                          type="button"
                          className="text-button wishlist-reply-explain-btn"
                          onClick={() => void openPrompt(selected, { mode: "explain" })}
                        >
                          <BookOpen size={12} aria-hidden="true" />
                          <span>{t("问 Web AI 解读")}</span>
                        </button>
                        <button
                          type="button"
                          className="text-button wishlist-reply-explain-btn"
                          onClick={() => void openPrompt(selected, { mode: "diagram" })}
                        >
                          <Palette size={12} aria-hidden="true" />
                          <span>{t("图解解读")}</span>
                        </button>
                      </span>
                    </div>
                    <p className="wishlist-delivery-note">{trimmedNotes}</p>
                  </div>
                );
              })()}

              {/* Read-first Description */}
              <div className="wishlist-section-head">
                <h3>{t("需求说明")}</h3>
                {canEdit && editingId !== selected.id && (
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      setEditingId(selected.id);
                      setSpecDraft(selected.spec_md);
                    }}
                  >
                    <Pencil size={13} />
                    {t("编辑")}
                  </button>
                )}
              </div>
              {editingId === selected.id ? (
                <div className="wishlist-spec-editor">
                  <textarea
                    aria-label={t("需求说明（支持 Markdown，回车直接换行）")}
                    className="field wishlist-spec-input"
                    rows={12}
                    value={specDraft}
                    maxLength={20000}
                    onChange={(event) => setSpecDraft(event.target.value)}
                  />
                  <div className="wishlist-detail-actions">
                    <button
                      type="button"
                      className="button button-small"
                      disabled={isBusy}
                      onClick={() => setEditingId("")}
                    >
                      {t("取消")}
                    </button>
                    <button
                      type="button"
                      className="button button-small button-primary"
                      disabled={isBusy}
                      onClick={async () => {
                        const saved = await apply(() =>
                          api<Snapshot>(`/wishes/${selected.id}`, {
                            method: "PATCH",
                            body: JSON.stringify({ spec_md: specDraft }),
                          }),
                        );
                        if (saved) setEditingId("");
                      }}
                    >
                      {t("保存")}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="wishlist-spec">
                  {selected.spec_md ? (
                    <Markdown preserveLineBreaks>{selected.spec_md}</Markdown>
                  ) : (
                    <p className="muted">{t("还没有填写需求说明。")}</p>
                  )}
                </div>
              )}

              {/* Spacious Screenshots & Attachments */}
              <section className="wishlist-attachments">
                <div className="wishlist-section-head">
                  <h3>
                    {t("主需求附件与截图")} · {selected.attachments.filter((item) => !item.feedback_id).length}
                  </h3>
                  {canEdit && (
                    <button
                      type="button"
                      className="text-button"
                      disabled={isBusy}
                      onClick={() => fileInput.current?.click()}
                    >
                      <Upload size={13} />
                      {t("添加截图 / 附件")}
                    </button>
                  )}
                </div>
                <input
                  ref={fileInput}
                  type="file"
                  multiple
                  hidden
                  onChange={(event) => {
                    void uploadFiles(Array.from(event.target.files ?? []));
                    event.target.value = "";
                  }}
                />
                {selected.attachments.filter((item) => !item.feedback_id).length > 0 ? (
                  <div className="wishlist-attachment-grid is-spacious">
                    {selected.attachments.filter((item) => !item.feedback_id).map((item) => (
                      <article key={item.id} className="wishlist-attachment">
                        {item.mime_type.startsWith("image/") ? (
                          <button
                            type="button"
                            className="wishlist-image-preview"
                            aria-label={t("放大并标注截图")}
                            onClick={() => setPreview(item)}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={attachmentSrc(item)} alt={item.filename} />
                          </button>
                        ) : (
                          <div className="wishlist-file-preview">
                            <FileText size={21} />
                          </div>
                        )}
                        <div className="wishlist-attachment-meta">
                          <span title={item.filename}>
                            {item.filename}
                            <small>{fileSize(item.size_bytes)}</small>
                          </span>
                          <div className="wishlist-attachment-actions">
                            {canEdit && item.mime_type.startsWith("image/") && (
                              <button
                                type="button"
                                className="wishlist-mark-btn"
                                disabled={isBusy}
                                aria-label={t("标注截图 {0}", item.filename)}
                                onClick={() => setPreview(item)}
                              >
                                <PenTool size={13} />
                                <span>{t("标注")}</span>
                              </button>
                            )}
                            <a
                              href={attachmentSrc(item)}
                              download={item.filename}
                              aria-label={t("下载附件 {0}", item.filename)}
                            >
                              <Download size={13} />
                            </a>
                            {canEdit && (
                              <button
                                type="button"
                                className="wishlist-delete"
                                disabled={isBusy}
                                aria-label={t("删除附件 {0}", item.filename)}
                                onClick={() => {
                                  setError("");
                                  setDeleteTarget({
                                    wishId: selected.id,
                                    title: selected.title,
                                    attachment: item,
                                  });
                                }}
                              >
                                <Trash2 size={13} />
                                <span>{t("删除")}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  canEdit && (
                    <button
                      type="button"
                      className="wishlist-upload-zone"
                      disabled={isBusy}
                      onClick={() => fileInput.current?.click()}
                    >
                      <Upload size={15} />
                      {t(
                        isBusy
                          ? "正在保存…"
                          : "支持 Ctrl+V 直接粘贴截图，或拖拽日志 / JSON 文件",
                      )}
                    </button>
                  )
                )}
              </section>

              {/* On-Demand Feedback Bar + Immutable Feedback History */}
              <section className="wishlist-feedback-section">
                <div className="wishlist-section-head">
                  <h3>
                    {t("体验反馈与多轮迭代")}
                    {(selected.feedbacks?.length ?? 0) > 0 ? ` · ${selected.feedbacks?.length}` : ""}
                  </h3>
                  {canEdit && selected.status !== "running" && selected.status !== "draft" && (
                    <button
                      type="button"
                      className="button button-small"
                      onClick={() => setFeedbackOpen((open) => !open)}
                    >
                      <MessageSquarePlus size={13} />
                      {t(feedbackOpen ? "收起反馈框" : "写体验反馈")}
                    </button>
                  )}
                </div>

                {feedbackOpen && canEdit && selected.status !== "running" && selected.status !== "draft" && (
                  <div
                    className="wishlist-feedback-card"
                    onPaste={(event) => {
                      const pasted = Array.from(event.clipboardData.items)
                        .filter((item) => item.type.startsWith("image/"))
                        .map((item) => item.getAsFile())
                        .filter((file): file is File => Boolean(file));
                      if (pasted.length) {
                        event.preventDefault();
                        event.stopPropagation();
                        setFeedbackFiles((prev) => [...prev, ...pasted]);
                        toast.success(t("已附带 {0} 张截图到本条反馈", pasted.length));
                      }
                    }}
                  >
                    <textarea
                      className="field wishlist-feedback-input"
                      rows={5}
                      maxLength={20000}
                      value={feedbackDraft}
                      disabled={isBusy}
                      aria-label={t("体验反馈 · 让 Agent 继续改")}
                      placeholder={t(
                        "用完感觉哪里怪、慢或不顺手？直接说你的感受（在这里 Ctrl+V 贴图会直接绑定到本条反馈），提交后 Agent 会自动接单继续改…",
                      )}
                      onChange={(event) => setFeedbackDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
                          event.preventDefault();
                          void submitFeedback(selected);
                        }
                      }}
                    />
                    {feedbackFiles.length > 0 && (
                      <div className="wishlist-pending-files" aria-label={t("本条反馈待附带截图")}>
                        {feedbackFiles.map((file, idx) => (
                          <div key={`${file.name}-${idx}`}>
                            <Paperclip size={12} />
                            <span>
                              {file.name} · {fileSize(file.size)}
                            </span>
                            <button
                              type="button"
                              className="text-button"
                              disabled={isBusy}
                              onClick={() =>
                                setFeedbackFiles((cur) => cur.filter((_, i) => i !== idx))
                              }
                            >
                              ×
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="wishlist-feedback-actions">
                      <button
                        type="button"
                        className="button button-small"
                        disabled={isBusy}
                        onClick={() => feedbackFileInput.current?.click()}
                      >
                        <Paperclip size={13} />
                        {t("附带截图")}
                      </button>
                      <button
                        type="button"
                        className="button button-small"
                        disabled={isBusy}
                        onClick={() =>
                          void openPrompt(selected, {
                            draftFeedback: feedbackDraft,
                            fromFeedbackComposer: true,
                          })
                        }
                      >
                        <Sparkles size={13} />
                        {t("问 Web AI 完善想法")}
                      </button>
                      <input
                        ref={feedbackFileInput}
                        type="file"
                        accept="image/*"
                        multiple
                        hidden
                        onChange={(event) => {
                          const picked = Array.from(event.target.files ?? []);
                          if (picked.length) setFeedbackFiles((cur) => [...cur, ...picked]);
                          event.target.value = "";
                        }}
                      />
                      <div className="wishlist-feedback-actions-right">
                        <button
                          type="button"
                          className="button button-small"
                          disabled={isBusy}
                          onClick={() => {
                            setFeedbackDraft("");
                            setFeedbackFiles([]);
                            setFeedbackOpen(false);
                          }}
                        >
                          {t("取消")}
                        </button>
                        <button
                          type="button"
                          className="button button-small button-primary"
                          disabled={isBusy || !feedbackDraft.trim()}
                          onClick={() => void submitFeedback(selected)}
                        >
                          <Send size={13} />
                          {t("提交反馈并交给 Agent")}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {(selected.feedbacks?.length ?? 0) > 0 && (
                  <div className="wishlist-feedback-timeline" aria-label={t("体验反馈历史")}>
                    <input
                      ref={timelineFileInput}
                      type="file"
                      accept="image/*"
                      multiple
                      hidden
                      onChange={(event) => {
                        const picked = Array.from(event.target.files ?? []);
                        if (picked.length && attachTargetFeedbackId) {
                          void uploadFiles(picked, attachTargetFeedbackId);
                        }
                        event.target.value = "";
                      }}
                    />
                    <ol className="wishlist-feedback-list">
                      {[...(selected.feedbacks ?? [])].reverse().map((fb, revIndex, arr) => {
                        const roundNo = arr.length - revIndex;
                        return (
                          <li
                            key={fb.id}
                            data-feedback-id={fb.id}
                            data-round-no={roundNo}
                            className={`wishlist-feedback-entry is-${fb.status}`}
                            onPaste={(event) => {
                              if (!canEdit || isBusy || fb.status !== "active") return;
                              const pasted = Array.from(event.clipboardData.items)
                                .filter((item) => item.type.startsWith("image/"))
                                .map((item) => item.getAsFile())
                                .filter((file): file is File => Boolean(file));
                              if (pasted.length) {
                                event.preventDefault();
                                event.stopPropagation();
                                void uploadFiles(pasted, fb.id);
                                toast.success(t("已粘贴 {0} 张截图到本条反馈", pasted.length));
                              }
                            }}
                          >
                            <div className="wishlist-feedback-entry-meta">
                              <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                                <span className="wishlist-feedback-round-pill">Round #{roundNo}</span>
                                <time dateTime={fb.created_at}>
                                  {formatWishTime(fb.created_at, now > 0)}
                                </time>
                              </span>
                              <div className="wishlist-feedback-entry-tools">
                                {canEdit && fb.status === "active" && editingFeedbackId !== fb.id && (
                                  <>
                                    <button
                                      type="button"
                                      className="text-button"
                                      disabled={isBusy}
                                      onClick={() => {
                                        setAttachTargetFeedbackId(fb.id);
                                        timelineFileInput.current?.click();
                                      }}
                                    >
                                      <Paperclip size={12} />
                                      {t("补图")}
                                    </button>
                                    <button
                                      type="button"
                                      className="text-button"
                                      disabled={isBusy}
                                      onClick={() => void openPrompt(selected)}
                                    >
                                      <Sparkles size={12} />
                                      {t("问 Web AI")}
                                    </button>
                                    <button
                                      type="button"
                                      className="text-button"
                                      disabled={isBusy}
                                      onClick={() => {
                                        setEditingFeedbackId(fb.id);
                                        setEditingFeedbackDraft(fb.feel);
                                      }}
                                    >
                                      <Pencil size={12} />
                                      {t("编辑")}
                                    </button>
                                  </>
                                )}
                                <span className={`wishlist-feedback-badge is-${fb.status}`}>
                                  {t(FEEDBACK_STATUS_LABELS[fb.status])}
                                </span>
                              </div>
                            </div>
                            {editingFeedbackId === fb.id ? (
                              <div className="wishlist-spec-editor">
                                <textarea
                                  className="field wishlist-feedback-input"
                                  rows={5}
                                  maxLength={20000}
                                  value={editingFeedbackDraft}
                                  disabled={isBusy}
                                  placeholder={t("支持直接 Ctrl+V 粘贴截图到本条反馈…")}
                                  onChange={(event) => setEditingFeedbackDraft(event.target.value)}
                                />
                                <div className="wishlist-feedback-actions">
                                  <button
                                    type="button"
                                    className="button button-small"
                                    disabled={isBusy}
                                    onClick={() => {
                                      setAttachTargetFeedbackId(fb.id);
                                      timelineFileInput.current?.click();
                                    }}
                                  >
                                    <Paperclip size={13} />
                                    {t("补图")}
                                  </button>
                                  <div className="wishlist-feedback-actions-right">
                                    <button
                                      type="button"
                                      className="button button-small"
                                      disabled={isBusy}
                                      onClick={() => setEditingFeedbackId("")}
                                    >
                                      {t("取消")}
                                    </button>
                                    <button
                                      type="button"
                                      className="button button-small button-primary"
                                      disabled={isBusy || !editingFeedbackDraft.trim()}
                                      onClick={() => void saveEditedFeedback(selected, fb.id)}
                                    >
                                      {t("保存")}
                                    </button>
                                  </div>
                                </div>
                              </div>
                            ) : (
                              <p className="wishlist-feedback-entry-text">{fb.feel}</p>
                            )}
                            {(fb.attachments?.length ?? 0) > 0 && (
                              <div className="wishlist-feedback-thumbs">
                                {(fb.attachments ?? []).map((att) => (
                                  <article key={att.id} className="wishlist-feedback-thumb">
                                    <button
                                      type="button"
                                      className="wishlist-feedback-thumb-preview"
                                      aria-label={t("放大并标注截图")}
                                      onClick={() => setPreview(att)}
                                    >
                                      {/* eslint-disable-next-line @next/next/no-img-element */}
                                      <img src={attachmentSrc(att)} alt={att.filename} />
                                    </button>
                                    <div className="wishlist-feedback-thumb-foot">
                                      <span className="wishlist-feedback-thumb-name" title={att.filename}>
                                        {att.filename}
                                      </span>
                                      <div className="wishlist-feedback-thumb-actions">
                                        {canEdit && att.mime_type.startsWith("image/") && (
                                          <button
                                            type="button"
                                            className="wishlist-mark-btn"
                                            disabled={isBusy}
                                            aria-label={t("标注截图 {0}", att.filename)}
                                            onClick={() => setPreview(att)}
                                          >
                                            <PenTool size={12} />
                                            <span>{t("标注")}</span>
                                          </button>
                                        )}
                                        <a
                                          href={attachmentSrc(att)}
                                          download={att.filename}
                                          aria-label={t("下载附件 {0}", att.filename)}
                                        >
                                          <Download size={12} />
                                        </a>
                                        {canEdit && (
                                          <button
                                            type="button"
                                            className="wishlist-delete"
                                            disabled={isBusy}
                                            aria-label={t("删除附件 {0}", att.filename)}
                                            onClick={() => {
                                              setError("");
                                              setDeleteTarget({
                                                wishId: selected.id,
                                                title: selected.title,
                                                attachment: att,
                                              });
                                            }}
                                          >
                                            <Trash2 size={12} />
                                            <span>{t("删除")}</span>
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  </article>
                                ))}
                              </div>
                            )}
                            {(() => {
                              const hasAnyRoundReply = (selected.feedbacks ?? []).some((item) => Boolean(item.agent_reply));
                              const replyText =
                                fb.agent_reply ||
                                (!hasAnyRoundReply && revIndex === 0 && fb.status === "resolved" ? selected.notes : "");
                              if (!replyText) return null;
                              return (
                                <div className="wishlist-feedback-reply" aria-label={t("Agent 本轮交付回复")}>
                                  <div className="wishlist-feedback-reply-head">
                                    <CheckCircle2 size={13} aria-hidden="true" />
                                    <span>{t("Agent 本轮交付回复")}</span>
                                    {fb.resolved_by_model && (
                                      <span className="wishlist-chip">{fb.resolved_by_model}</span>
                                    )}
                                    {fb.resolved_at && (
                                      <time dateTime={fb.resolved_at}>
                                        {formatWishTime(fb.resolved_at, now > 0)}
                                      </time>
                                    )}
                                    <button
                                      type="button"
                                      className="text-button wishlist-reply-explain-btn"
                                      onClick={() =>
                                        void openPrompt(selected, {
                                          mode: "explain",
                                          feedbackId: fb.id,
                                          roundNo,
                                        })
                                      }
                                    >
                                      <BookOpen size={12} aria-hidden="true" />
                                      <span>{t("问 Web AI 解读本轮")}</span>
                                    </button>
                                    <button
                                      type="button"
                                      className="text-button wishlist-reply-explain-btn"
                                      onClick={() =>
                                        void openPrompt(selected, {
                                          mode: "diagram",
                                          feedbackId: fb.id,
                                          roundNo,
                                        })
                                      }
                                    >
                                      <Palette size={12} aria-hidden="true" />
                                      <span>{t("图解解读")}</span>
                                    </button>
                                  </div>
                                  <p className="wishlist-feedback-reply-text">{replyText}</p>
                                </div>
                              );
                            })()}
                          </li>
                        );
                      })}
                    </ol>
                  </div>
                )}
              </section>
            </div>
          </div>
        </section>
      )}
      {deleteTarget && (
        <Modal
          title={t(
            deleteTarget.attachment ? "删除这个附件？" : "删除这条许愿？",
          )}
          onClose={() => setDeleteTarget(null)}
          isBusy={isBusy}
        >
          <p className="muted">
            {deleteTarget.attachment
              ? t("将永久删除附件“{0}”。", deleteTarget.attachment.filename)
              : t("将永久删除许愿“{0}”、Spec 和全部附件。", deleteTarget.title)}
          </p>
          {error && (
            <p className="wishlist-error" role="alert">
              {error}
            </p>
          )}
          <div className="modal-actions">
            <button
              type="button"
              className="button"
              disabled={isBusy}
              onClick={() => setDeleteTarget(null)}
            >
              {t("取消")}
            </button>
            <button
              type="button"
              className="button button-danger"
              disabled={isBusy}
              onClick={() => void confirmDelete()}
            >
              {t(isBusy ? "处理中…" : "确认删除")}
            </button>
          </div>
        </Modal>
      )}
      {promptWish && (
        <WishPromptModal
          wish={promptWish}
          canEdit={canEdit}
          onClose={() => setPromptWish(null)}
          onApplyFeedback={async (refinedFeel) => {
            if (promptWish.fromFeedbackComposer || !promptWish.activeFeedbackId) {
              setFeedbackDraft(refinedFeel);
              setFeedbackOpen(true);
              toast.success(t("已回填到体验反馈框，可检查后直接提交"));
              setPromptWish(null);
              return true;
            }
            const saved = await apply(() =>
              api<Snapshot>(`/wishes/${promptWish.id}/feedback/${promptWish.activeFeedbackId}`, {
                method: "PATCH",
                body: JSON.stringify({ feel: refinedFeel }),
              }),
            );
            if (saved) {
              toast.success(t("已将 Web AI 整理的内容更新到最新体验反馈"));
              setPromptWish(null);
              return true;
            }
            // If the previous feedback round was already resolved/closed, fall back cleanly to the composer
            setFeedbackDraft(refinedFeel);
            setFeedbackOpen(true);
            setError("");
            toast.success(t("已回填到体验反馈框，可检查后直接提交"));
            setPromptWish(null);
            return true;
          }}
          onApplySpec={async (refinedSpec) => {
            const saved = await apply(() =>
              api<Snapshot>(`/wishes/${promptWish.id}`, {
                method: "PATCH",
                body: JSON.stringify({ spec_md: refinedSpec }),
              }),
            );
            if (saved) {
              toast.success(t("已将 Web AI 整理的内容写入需求说明"));
              setPromptWish(null);
            }
            return saved;
          }}
        />
      )}
      {viewMode === "detail" && detailSelection && selected && (
        <div
          className="selection-floating-toolbar wishlist-selection-toolbar"
          role="toolbar"
          aria-label={t("选中文字快捷解读")}
          style={{
            position: "fixed",
            left: `${detailSelection.x}px`,
            top: `${detailSelection.y}px`,
            transform: "translateX(-50%)",
            zIndex: 60,
          }}
        >
          <button
            type="button"
            className="selection-toolbar-btn is-primary"
            onClick={() =>
              void openPrompt(selected, {
                mode: "explain",
                feedbackId: detailSelection.feedbackId,
                roundNo: detailSelection.roundNo,
                selection: detailSelection.text,
              })
            }
          >
            <BookOpen size={13} aria-hidden="true" />
            <span>{t("问 Web AI 解读这句")}</span>
          </button>
          <button
            type="button"
            className="selection-toolbar-btn"
            onClick={() =>
              void openPrompt(selected, {
                mode: "diagram",
                feedbackId: detailSelection.feedbackId,
                roundNo: detailSelection.roundNo,
                selection: detailSelection.text,
              })
            }
          >
            <Palette size={13} aria-hidden="true" />
            <span>{t("图解这句")}</span>
          </button>
        </div>
      )}
      {preview && selected && (
        <WishImageAnnotatorModal
          filename={preview.filename}
          src={attachmentSrc(preview)}
          canEdit={canEdit}
          onClose={() => setPreview(null)}
          onSave={(blob) => saveAnnotatedAttachment(selected.id, preview, blob)}
        />
      )}
      </div>
    </main>
  );
}
