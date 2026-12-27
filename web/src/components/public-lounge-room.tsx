"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Hash, Send, Sparkles } from "lucide-react";
import { api, errorMessage, getDemoVisitorId } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";

type MessageKind = "chat" | "feedback" | "checkin";

type DemoMessage = {
  id: string;
  nickname: string;
  kind: MessageKind;
  body: string;
  created_at: string;
};

type PresenceStatus = {
  active: number;
  limit: number;
};

const NICKNAME_STORAGE_KEY = "torchcode_demo_nickname";
const MY_MESSAGES_STORAGE_KEY = "torchcode_demo_my_msg_ids";

const CHANNELS: Array<{
  id: "all" | MessageKind;
  zh: string;
  en: string;
  descZh: string;
  descEn: string;
}> = [
  {
    id: "all",
    zh: "全部消息",
    en: "all-messages",
    descZh: "聊聊 PyTorch 算子灵感、打卡 CS336 Assignment 1，或随手丢个想法",
    descEn: "Chat about PyTorch kernels, check in on CS336 Assignment 1, or drop a thought",
  },
  {
    id: "chat",
    zh: "自由交流",
    en: "general-chat",
    descZh: "自由讨论算子实现细节、数值稳定性与刷题思路",
    descEn: "Discuss kernel implementation tricks, numerics, and problem-solving ideas",
  },
  {
    id: "feedback",
    zh: "体验反馈",
    en: "feedback",
    descZh: "欢迎分享你对 TorchCode 的真实手感、界面建议或 Bug 复现路径",
    descEn: "Share real UX impressions, design ideas, or bug repros for TorchCode",
  },
  {
    id: "checkin",
    zh: "刷题打卡",
    en: "check-in",
    descZh: "记录今天 AC 的算子或跑通的 CS336 实验模块，互相打气 ✨",
    descEn: "Celebrate solved kernels or completed CS336 lab modules together ✨",
  },
];

const KIND_TAG: Record<MessageKind, { zh: string; en: string }> = {
  chat: { zh: "自由交流", en: "chat" },
  feedback: { zh: "体验反馈", en: "feedback" },
  checkin: { zh: "刷题打卡", en: "check-in" },
};

const QUICK_STARTERS: Array<{
  kind: MessageKind;
  emoji: string;
  labelZh: string;
  labelEn: string;
  textZh: string;
  textEn: string;
}> = [
  {
    kind: "chat",
    emoji: "👋",
    labelZh: "打个招呼",
    labelEn: "Say hi",
    textZh: "大家好！刚来到 TorchCode 晚间自习室，准备刷几道 PyTorch 算子题 👋",
    textEn: "Hey everyone! Just dropped into TorchCode Lounge to practice some PyTorch kernels 👋",
  },
  {
    kind: "checkin",
    emoji: "🔥",
    labelZh: "打卡 CS336 A1",
    labelEn: "Check in CS336",
    textZh: "今日打卡：正在挑战 CS336 Assignment 1 的 Transformer 训练流水线！🔥",
    textEn: "Daily check-in: working through the CS336 Assignment 1 Transformer training lab! 🔥",
  },
  {
    kind: "feedback",
    emoji: "💡",
    labelZh: "提建议",
    labelEn: "Feedback",
    textZh: "提一个小建议：",
    textEn: "Quick product suggestion: ",
  },
];

const QUICK_EMOJIS = ["🔥", "✨", "🎉", "👀"];

const AVATAR_TONES = ["is-sky", "is-emerald", "is-ember", "is-violet", "is-amber"] as const;

function avatarToneFor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

function initialsFor(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return "ME";
  const words = cleaned.split(/[\s_-]+/).filter(Boolean);
  if (words.length >= 2) {
    return (words[0][0] + words[1][0]).toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

function formatClockTime(iso: string, locale: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const date = new Date(ts);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString(locale === "en" ? "en-US" : "zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  }
  return date.toLocaleDateString(locale === "en" ? "en-US" : "zh-CN", {
    month: "short",
    day: "numeric",
  });
}

function renderMessageBody(text: string) {
  const parts = text.split(/(`[^`\n]{1,60}`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code key={idx} className="lounge-inline-code">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

function readStoredMyIds(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(MY_MESSAGES_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function PublicLoungeRoom() {
  const { locale } = useLanguage();
  const zh = locale === "zh-CN";
  const [messages, setMessages] = useState<DemoMessage[]>([]);
  const [presence, setPresence] = useState<PresenceStatus>({ active: 1, limit: 50 });
  const [activeChannel, setActiveChannel] = useState<"all" | MessageKind>("all");
  const [composeKind, setComposeKind] = useState<MessageKind>("chat");
  const [nickname, setNickname] = useState(() => {
    if (typeof window === "undefined") return "";
    try {
      return window.localStorage.getItem(NICKNAME_STORAGE_KEY) || "";
    } catch {
      return "";
    }
  });
  const [myIds, setMyIds] = useState<string[]>(() => readStoredMyIds());
  const [body, setBody] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [loading, setLoading] = useState(true);

  const streamRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const prevCountRef = useRef(0);

  const loadRoom = useCallback(async () => {
    try {
      const [msgData, statusData] = await Promise.all([
        api<{ messages: DemoMessage[] }>("/demo/messages?limit=100"),
        api<PresenceStatus>("/demo/status").catch(() => null),
      ]);
      setMessages(msgData.messages || []);
      if (statusData && typeof statusData.active === "number") {
        setPresence({ active: Math.max(1, statusData.active), limit: statusData.limit || 50 });
      }
    } catch {
      // Keep room usable during transient poll error
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void loadRoom();
    });
    const poll = window.setInterval(() => {
      if (!document.hidden) void loadRoom();
    }, 8_000);
    return () => {
      active = false;
      window.clearInterval(poll);
    };
  }, [loadRoom]);

  // Chronological order (oldest -> newest) like a real chat room
  const chronological = useMemo(() => {
    const filtered = activeChannel === "all" ? messages : messages.filter((m) => m.kind === activeChannel);
    return [...filtered].reverse();
  }, [messages, activeChannel]);

  const channelCounts = useMemo(
    () => ({
      all: messages.length,
      chat: messages.filter((m) => m.kind === "chat").length,
      feedback: messages.filter((m) => m.kind === "feedback").length,
      checkin: messages.filter((m) => m.kind === "checkin").length,
    }),
    [messages],
  );

  const activeMembers = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    if (nickname.trim()) {
      seen.add(nickname.trim());
      list.push(nickname.trim());
    }
    for (const msg of messages) {
      if (msg.nickname && !seen.has(msg.nickname)) {
        seen.add(msg.nickname);
        list.push(msg.nickname);
        if (list.length >= 6) break;
      }
    }
    return list;
  }, [messages, nickname]);

  useEffect(() => {
    const el = streamRef.current;
    if (!el) return;
    if (chronological.length !== prevCountRef.current) {
      prevCountRef.current = chronological.length;
      el.scrollTop = el.scrollHeight;
    }
  }, [chronological.length, activeChannel]);

  const currentChannelMeta = CHANNELS.find((c) => c.id === activeChannel) || CHANNELS[0];
  const myIdSet = useMemo(() => new Set(myIds), [myIds]);

  function selectChannel(id: "all" | MessageKind) {
    setActiveChannel(id);
    if (id !== "all") {
      setComposeKind(id);
    }
  }

  function cycleComposeKind() {
    const order: MessageKind[] = ["chat", "feedback", "checkin"];
    const next = order[(order.indexOf(composeKind) + 1) % order.length];
    setComposeKind(next);
  }

  function applyStarter(starter: (typeof QUICK_STARTERS)[number]) {
    setComposeKind(starter.kind);
    setBody(zh ? starter.textZh : starter.textEn);
    inputRef.current?.focus();
  }

  function appendEmoji(emoji: string) {
    setBody((prev) => `${prev}${prev && !prev.endsWith(" ") ? " " : ""}${emoji}`);
    inputRef.current?.focus();
  }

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
        headers: { "X-TorchCode-Demo-Visitor": getDemoVisitorId() },
        body: JSON.stringify({ nickname: nick, kind: composeKind, body: trimmed }),
      });
      setMessages((prev) => [created, ...prev.filter((m) => m.id !== created.id)]);
      setMyIds((prev) => {
        const next = [...prev.slice(-40), created.id];
        try {
          window.localStorage.setItem(MY_MESSAGES_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // optional
        }
        return next;
      });
      setBody("");
      if (activeChannel !== "all" && activeChannel !== composeKind) {
        setActiveChannel(composeKind);
      }
    } catch (caught) {
      setSendError(errorMessage(caught));
    } finally {
      setIsSending(false);
    }
  }

  const displaySelfName = nickname.trim() || (zh ? "匿名访客" : "Guest");

  return (
    <main className="lounge-page" data-tc-route="lounge">
      <section className="lounge-shell" aria-label={zh ? "Torch Café 公开聊天室" : "Torch Café Live Chat Room"}>
        <aside className="lounge-sidebar">
          <div className="lounge-brand">
            <div className="lounge-mascot-wrap">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/visuals/lounge-ember-cat.svg"
                alt={zh ? "TorchCode 小橘猫吉祥物" : "TorchCode Ember Cat Mascot"}
                className="lounge-mascot-img"
              />
              <span className="lounge-mascot-dot" aria-hidden="true" />
            </div>
            <div className="lounge-brand-text">
              <h1>{zh ? "Torch Café 聊天室" : "Torch Café Chat"}</h1>
              <span className="lounge-online-text">
                <span className="lounge-online-dot" aria-hidden="true" />
                {zh ? `${presence.active}/${presence.limit} 在线` : `${presence.active}/${presence.limit} online`}
              </span>
            </div>
          </div>

          <div className="lounge-channel-section">
            <p className="lounge-section-label">{zh ? "频道列表" : "CHANNELS"}</p>
            <nav className="lounge-channel-list" aria-label={zh ? "聊天频道" : "Chat channels"}>
              {CHANNELS.map((channel) => {
                const isActive = activeChannel === channel.id;
                return (
                  <button
                    key={channel.id}
                    type="button"
                    className={`lounge-channel-btn${isActive ? " is-active" : ""}`}
                    onClick={() => selectChannel(channel.id)}
                  >
                    <span className="lounge-channel-left">
                      <Hash size={14} aria-hidden="true" />
                      <span>{zh ? channel.zh : channel.en}</span>
                    </span>
                    <span className="lounge-channel-count">{channelCounts[channel.id]}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="lounge-sidebar-footer">
            <div className="lounge-members-head">
              <span>{zh ? "近期活跃伙伴" : "Recent learners"}</span>
              <span className="lounge-active-count">
                {zh ? `${presence.active} 在线` : `${presence.active} active`}
              </span>
            </div>
            <div className="lounge-avatar-stack">
              {activeMembers.map((member) =>
                member === "TorchCode" ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    key={member}
                    src="/visuals/lounge-ember-cat.svg"
                    alt={member}
                    title={member}
                    className="lounge-stack-avatar is-img"
                  />
                ) : (
                  <span
                    key={member}
                    title={member}
                    className={`lounge-stack-avatar ${avatarToneFor(member)}`}
                  >
                    {initialsFor(member)}
                  </span>
                ),
              )}
            </div>
            <p className="lounge-cozy-note">
              <Sparkles size={12} aria-hidden="true" />
              {zh ? "欢迎友好交流 · 一起攻克算子与系统题" : "Be kind · debug kernels & systems together"}
            </p>
          </div>
        </aside>

        <div className="lounge-main">
          <header className="lounge-room-head">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/visuals/lounge-cozy-cafe.svg"
              alt=""
              aria-hidden="true"
              className="lounge-room-banner-art"
            />
            <div className="lounge-room-head-left">
              <div className="lounge-room-title-row">
                <Hash size={17} className="lounge-room-hash" aria-hidden="true" />
                <h2>{zh ? currentChannelMeta.zh : currentChannelMeta.en}</h2>
                <span className="lounge-live-badge">Live</span>
              </div>
              <p>{zh ? currentChannelMeta.descZh : currentChannelMeta.descEn}</p>
            </div>
            <div className="lounge-starters">
              {QUICK_STARTERS.map((starter) => (
                <button
                  key={starter.labelEn}
                  type="button"
                  className="lounge-starter-pill"
                  onClick={() => applyStarter(starter)}
                >
                  <span aria-hidden="true">{starter.emoji}</span>
                  <span>{zh ? starter.labelZh : starter.labelEn}</span>
                </button>
              ))}
            </div>
          </header>

          <div ref={streamRef} className="lounge-stream" role="log" aria-live="polite">
            <div className="lounge-day-divider">
              <span>{zh ? "今天 · Torch Café 晚间自习室" : "Today · Torch Café Study Lounge"}</span>
            </div>

            {loading ? (
              <div className="lounge-empty-state">
                <p>{zh ? "正在连接聊天室…" : "Connecting to chat room…"}</p>
              </div>
            ) : chronological.length === 0 ? (
              <div className="lounge-empty-state">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/visuals/lounge-ember-cat.svg" alt="" className="lounge-empty-mascot" />
                <p>
                  {zh
                    ? "这个频道还很安静，点上方快捷胶囊或直接发第一条消息打个招呼吧 ✨"
                    : "Quiet in this channel so far — tap a starter chip or say hello below ✨"}
                </p>
              </div>
            ) : (
              chronological.map((msg) => {
                const isOwn = myIdSet.has(msg.id);
                const isMascot = msg.nickname === "TorchCode";
                return (
                  <article key={msg.id} className={`lounge-msg-row${isOwn ? " is-own" : ""}`}>
                    {!isOwn && (
                      isMascot ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src="/visuals/lounge-ember-cat.svg"
                          alt={msg.nickname}
                          className="lounge-msg-avatar is-img"
                        />
                      ) : (
                        <span className={`lounge-msg-avatar ${avatarToneFor(msg.nickname)}`} aria-hidden="true">
                          {initialsFor(msg.nickname)}
                        </span>
                      )
                    )}

                    <div className="lounge-msg-col">
                      <div className="lounge-msg-meta">
                        {isOwn ? (
                          <>
                            <time>{formatClockTime(msg.created_at, locale)}</time>
                            <span className={`lounge-msg-channel is-${msg.kind}`}>
                              # {zh ? KIND_TAG[msg.kind].zh : KIND_TAG[msg.kind].en}
                            </span>
                            <strong>{msg.nickname}</strong>
                          </>
                        ) : (
                          <>
                            <strong>{msg.nickname}</strong>
                            <span className={`lounge-msg-channel is-${msg.kind}`}>
                              # {zh ? KIND_TAG[msg.kind].zh : KIND_TAG[msg.kind].en}
                            </span>
                            <time>{formatClockTime(msg.created_at, locale)}</time>
                          </>
                        )}
                      </div>
                      <div className={`lounge-bubble${isOwn ? " is-own" : ""}`}>
                        {renderMessageBody(msg.body)}
                      </div>
                    </div>

                    {isOwn && (
                      <span className="lounge-msg-avatar is-ember" aria-hidden="true">
                        {initialsFor(msg.nickname)}
                      </span>
                    )}
                  </article>
                );
              })
            )}
          </div>

          <form className="lounge-dock-wrap" onSubmit={(e) => void handleSend(e)}>
            <div className="lounge-dock">
              <label className="lounge-nick-chip" title={zh ? "修改你的聊天昵称" : "Set your chat nickname"}>
                <span className="lounge-nick-avatar" aria-hidden="true">
                  {initialsFor(displaySelfName)}
                </span>
                <input
                  className="lounge-nick-input"
                  maxLength={24}
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  placeholder={zh ? "昵称" : "Name"}
                />
              </label>

              <button
                type="button"
                className={`lounge-kind-toggle is-${composeKind}`}
                onClick={cycleComposeKind}
                title={zh ? "点击切换消息频道" : "Click to switch message channel"}
              >
                # {zh ? KIND_TAG[composeKind].zh : KIND_TAG[composeKind].en}
              </button>

              <textarea
                ref={inputRef}
                className="lounge-chat-input"
                rows={1}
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
                    ? `在 #${KIND_TAG[composeKind].zh} 发一条消息聊聊… (Enter 发送)`
                    : `Message #${KIND_TAG[composeKind].en}… (Enter to send)`
                }
              />

              <div className="lounge-emoji-bar" role="group" aria-label={zh ? "快捷表情" : "Quick reactions"}>
                {QUICK_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    className="lounge-emoji-btn"
                    onClick={() => appendEmoji(emoji)}
                    aria-label={emoji}
                  >
                    {emoji}
                  </button>
                ))}
              </div>

              <button
                type="submit"
                className="lounge-send-btn"
                disabled={isSending || !body.trim()}
              >
                <span>{zh ? "发送" : "Send"}</span>
                <Send size={13} aria-hidden="true" />
              </button>
            </div>
            {sendError && <p className="demo-lounge-error" role="alert">{sendError}</p>}
          </form>
        </div>
      </section>
    </main>
  );
}
