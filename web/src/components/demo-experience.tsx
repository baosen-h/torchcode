"use client";

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { ExternalLink, MessageSquare, Palette, RefreshCw, Send, Sparkles, Users, X } from "lucide-react";
import { api, errorMessage, getDemoVisitorId } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";

type PresenceState = {
  admitted: boolean;
  active: number;
  limit: number;
  retry_after_seconds?: number;
  can_run_code?: boolean;
};

type DemoMessage = {
  id: string;
  nickname: string;
  kind: "chat" | "feedback" | "checkin";
  body: string;
  created_at: string;
};

const NICKNAME_STORAGE_KEY = "torchcode_demo_nickname";

const KIND_META: Record<DemoMessage["kind"], { zh: string; en: string }> = {
  chat: { zh: "交流", en: "Chat" },
  feedback: { zh: "反馈", en: "Feedback" },
  checkin: { zh: "打卡", en: "Check-in" },
};

function formatShortTime(iso: string, locale: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return locale === "en" ? "just now" : "刚刚";
  if (diffSec < 3600) return locale === "en" ? `${Math.floor(diffSec / 60)}m ago` : `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return locale === "en" ? `${Math.floor(diffSec / 3600)}h ago` : `${Math.floor(diffSec / 3600)} 小时前`;
  return new Date(ts).toLocaleDateString(locale === "en" ? "en-US" : "zh-CN", { month: "short", day: "numeric" });
}

function initialsFor(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return "?";
  const words = cleaned.split(/[\s_-]+/).filter(Boolean);
  if (words.length >= 2) {
    return (words[0][0] + words[1][0]).toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

export function DemoHeaderControls() {
  const { t, locale } = useLanguage();
  const zh = locale === "zh-CN";
  const [presence, setPresence] = useState<PresenceState | null>(null);
  const [countdown, setCountdown] = useState(0);
  const [loungeOpen, setLoungeOpen] = useState(false);
  const [messages, setMessages] = useState<DemoMessage[]>([]);
  const [filter, setFilter] = useState<"all" | DemoMessage["kind"]>("all");
  const [nickname, setNickname] = useState(() => {
    if (typeof window === "undefined") return "";
    try {
      return window.localStorage.getItem(NICKNAME_STORAGE_KEY) || "";
    } catch {
      return "";
    }
  });
  const [kind, setKind] = useState<DemoMessage["kind"]>("chat");
  const [body, setBody] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState("");

  const sendHeartbeat = useCallback(async () => {
    const visitorId = getDemoVisitorId();
    if (!visitorId) return;
    try {
      const next = await api<PresenceState>("/demo/presence", {
        method: "POST",
        body: JSON.stringify({ visitor_id: visitorId }),
      });
      setPresence(next);
      setCountdown(next.admitted ? 0 : next.retry_after_seconds || 15);
    } catch {
      // Keep UI usable if transient hiccup occurs
    }
  }, []);

  const loadMessages = useCallback(async () => {
    try {
      const data = await api<{ messages: DemoMessage[] }>("/demo/messages?limit=60");
      setMessages(data.messages || []);
    } catch {
      // Ignore background refresh failures
    }
  }, []);

  useEffect(() => {
    void sendHeartbeat();
    const timer = window.setInterval(() => {
      if (!document.hidden) void sendHeartbeat();
    }, 45_000);
    const onVisible = () => {
      if (!document.hidden) void sendHeartbeat();
    };
    const onBeforeUnload = () => {
      const vid = getDemoVisitorId();
      if (!vid) return;
      try {
        void fetch("/api/demo/presence", {
          method: "DELETE",
          keepalive: true,
          headers: { "X-TorchCode-Guest": "1", "X-TorchCode-Demo-Visitor": vid },
        });
      } catch {
        // best effort
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [sendHeartbeat]);

  useEffect(() => {
    if (!presence || presence.admitted) return;
    const tick = window.setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          void sendHeartbeat();
          return 15;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(tick);
  }, [presence, sendHeartbeat]);

  useEffect(() => {
    if (!loungeOpen) return;
    void loadMessages();
    const poll = window.setInterval(() => {
      if (!document.hidden) void loadMessages();
    }, 12_000);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setLoungeOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearInterval(poll);
      window.removeEventListener("keydown", onKey);
    };
  }, [loungeOpen, loadMessages]);

  async function handleSend(event?: React.FormEvent) {
    event?.preventDefault();
    const trimmed = body.trim();
    if (!trimmed || isSending) return;
    setIsSending(true);
    setSendError("");
    try {
      const nick = nickname.trim().slice(0, 24);
      try {
        if (nick) window.localStorage.setItem(NICKNAME_STORAGE_KEY, nick);
      } catch {
        // optional
      }
      const created = await api<DemoMessage>("/demo/messages", {
        method: "POST",
        body: JSON.stringify({ nickname: nick, kind, body: trimmed }),
      });
      setMessages((prev) => [created, ...prev.filter((m) => m.id !== created.id)]);
      setBody("");
    } catch (caught) {
      setSendError(errorMessage(caught));
    } finally {
      setIsSending(false);
    }
  }

  const visibleMessages = filter === "all" ? messages : messages.filter((m) => m.kind === filter);
  const channelCounts = {
    all: messages.length,
    chat: messages.filter((m) => m.kind === "chat").length,
    feedback: messages.filter((m) => m.kind === "feedback").length,
    checkin: messages.filter((m) => m.kind === "checkin").length,
  };
  const isFull = presence !== null && !presence.admitted;
  const portalTarget = typeof document !== "undefined" ? document.body : null;

  return (
    <>
      <div className="demo-header-group">
        <span
          className="demo-slot-pill"
          title={
            zh
              ? "公开演示站支持直接运行代码；为保障流畅度同时限制在线访客席位"
              : "Live public demo with runnable Python sandbox and capped concurrent visitor slots"
          }
        >
          <Users size={13} aria-hidden="true" />
          <span>
            {presence
              ? zh
                ? `公开体验 · ${presence.active}/${presence.limit}`
                : `Live Demo · ${presence.active}/${presence.limit}`
              : zh
                ? "公开体验"
                : "Live Demo"}
          </span>
        </span>
        <Link
          href="/visual-assets"
          className="demo-lounge-btn"
          title={zh ? "自由切换壁纸、字体、动效与品牌色板" : "Switch wallpapers, fonts, effects & palettes"}
        >
          <Palette size={14} aria-hidden="true" />
          <span>{t("视觉资产")}</span>
        </Link>
        <button
          type="button"
          className="demo-lounge-btn"
          onClick={() => setLoungeOpen(true)}
        >
          <MessageSquare size={14} aria-hidden="true" />
          <span>{t("交流与反馈")}</span>
        </button>
      </div>

      {isFull && portalTarget && createPortal(
        <div className="demo-full-backdrop" role="dialog" aria-modal="true" aria-label={t("体验席位已满")}>
          <div className="demo-full-card">
            <div className="demo-full-badge">
              <Sparkles size={14} aria-hidden="true" />
              <span>{zh ? `当前席位已满 (${presence.active} / ${presence.limit})` : `Demo Full (${presence.active} / ${presence.limit})`}</span>
            </div>
            <h2>{zh ? "公开体验站当前访客较多" : "Public Demo Capacity Reached"}</h2>
            <p>
              {zh
                ? "为了保证每位在线访客都能流畅运行 PyTorch 测试与浏览项目，公开演示站限制了同时在线人数。系统会在倒计时结束后自动为你重连。"
                : "To keep live Python/PyTorch code execution responsive for active visitors, concurrent demo sessions are capped. We will retry automatically."}
            </p>
            <div className="demo-full-actions">
              <button type="button" className="button button-primary" onClick={() => void sendHeartbeat()}>
                <RefreshCw size={14} aria-hidden="true" />
                {zh ? `立即重试 (${countdown}s)` : `Retry Now (${countdown}s)`}
              </button>
              <a
                className="button"
                href="https://github.com/baosen-h/torchcode#quick-start"
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink size={14} aria-hidden="true" />
                {zh ? "本地自部署（无限额度）" : "Self-Host Locally"}
              </a>
            </div>
          </div>
        </div>,
        portalTarget,
      )}

      {loungeOpen && portalTarget && createPortal(
        <div className="demo-lounge-backdrop" onClick={() => setLoungeOpen(false)}>
          <aside
            className="demo-lounge-drawer"
            role="dialog"
            aria-modal="true"
            aria-label={t("公开交流与反馈")}
            onClick={(event) => event.stopPropagation()}
          >
            <header className="demo-lounge-head">
              <div className="demo-lounge-head-main">
                <div className="demo-lounge-title-row">
                  <span className="demo-lounge-title-icon" aria-hidden="true">
                    <MessageSquare size={15} />
                  </span>
                  <h2>{t("公开交流与反馈")}</h2>
                  {presence && (
                    <span className="demo-lounge-online-pill">
                      <span className="demo-lounge-online-dot" aria-hidden="true" />
                      {zh ? `${presence.active}/${presence.limit} 在线` : `${presence.active}/${presence.limit} online`}
                    </span>
                  )}
                </div>
                <p>
                  {zh
                    ? "与正在刷题的开发者实时交流、打卡 CS336 Assignment 1 或提交产品建议"
                    : "Chat with learners in real time, check in on CS336 Assignment 1, or leave feedback"}
                </p>
              </div>
              <button
                type="button"
                className="demo-lounge-close"
                aria-label={t("关闭")}
                onClick={() => setLoungeOpen(false)}
              >
                <X size={16} />
              </button>
            </header>

            <div className="demo-lounge-filters-wrap">
              <div className="demo-lounge-filters" role="tablist" aria-label={t("筛选留言类型")}>
                {(["all", "chat", "feedback", "checkin"] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    role="tab"
                    aria-selected={filter === tab}
                    className={`demo-lounge-tab${filter === tab ? " is-active" : ""}`}
                    onClick={() => setFilter(tab)}
                  >
                    <span>{tab === "all" ? (zh ? "全部" : "All") : zh ? KIND_META[tab].zh : KIND_META[tab].en}</span>
                    <span className="demo-lounge-tab-count">{channelCounts[tab]}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="demo-lounge-feed">
              {visibleMessages.length === 0 ? (
                <div className="demo-lounge-empty">
                  <MessageSquare size={22} aria-hidden="true" />
                  <p>{zh ? "还没有这一类的留言，来发第一条吧。" : "No messages in this channel yet — say hi!"}</p>
                </div>
              ) : (
                visibleMessages.map((msg) => (
                  <article key={msg.id} className="demo-lounge-msg">
                    <span className={`demo-lounge-avatar is-${msg.kind}`} aria-hidden="true">
                      {initialsFor(msg.nickname)}
                    </span>
                    <div className="demo-lounge-msg-body">
                      <div className="demo-lounge-msg-meta">
                        <strong>{msg.nickname}</strong>
                        <span className={`demo-msg-tag is-${msg.kind}`}>
                          {zh ? KIND_META[msg.kind].zh : KIND_META[msg.kind].en}
                        </span>
                        <time>{formatShortTime(msg.created_at, locale)}</time>
                      </div>
                      <p>{msg.body}</p>
                    </div>
                  </article>
                ))
              )}
            </div>

            <form className="demo-lounge-composer-wrap" onSubmit={(e) => void handleSend(e)}>
              <div className="demo-lounge-composer-card">
                <div className="demo-lounge-composer-top">
                  <label className="demo-lounge-nick-label">
                    <span>{zh ? "昵称:" : "Name:"}</span>
                    <input
                      className="demo-lounge-nick"
                      maxLength={24}
                      value={nickname}
                      onChange={(e) => setNickname(e.target.value)}
                      placeholder={zh ? "匿名访客" : "Guest"}
                    />
                  </label>
                  <div className="demo-lounge-kind-picks" role="group" aria-label={t("选择留言分类")}>
                    {(["chat", "feedback", "checkin"] as const).map((k) => (
                      <button
                        key={k}
                        type="button"
                        className={`demo-kind-chip${kind === k ? " is-active" : ""}`}
                        onClick={() => setKind(k)}
                      >
                        {zh ? KIND_META[k].zh : KIND_META[k].en}
                      </button>
                    ))}
                  </div>
                </div>

                <textarea
                  className="demo-lounge-textarea"
                  rows={2}
                  maxLength={500}
                  value={body}
                  onChange={(e) => {
                    setBody(e.target.value);
                    setSendError("");
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void handleSend();
                    }
                  }}
                  placeholder={
                    zh
                      ? "说点什么，或留下体验建议… (Enter 发送)"
                      : "Say hello or leave product feedback… (Enter to send)"
                  }
                />

                <div className="demo-lounge-composer-foot">
                  <span className="demo-lounge-hint">
                    {zh ? "Shift + Enter 换行" : "Shift + Enter for newline"}
                  </span>
                  <button
                    type="submit"
                    className="demo-lounge-send"
                    disabled={isSending || !body.trim()}
                  >
                    <Send size={13} aria-hidden="true" />
                    <span>{zh ? "发送" : "Send"}</span>
                  </button>
                </div>
              </div>
              {sendError && <p className="demo-lounge-error" role="alert">{sendError}</p>}
            </form>
          </aside>
        </div>,
        portalTarget,
      )}
    </>
  );
}
