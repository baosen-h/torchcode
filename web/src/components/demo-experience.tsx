"use client";

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ExternalLink, MessageSquare, RefreshCw, Sparkles, Users } from "lucide-react";
import { api, getDemoVisitorId } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";

type PresenceState = {
  admitted: boolean;
  active: number;
  limit: number;
  retry_after_seconds?: number;
  can_run_code?: boolean;
};

export function DemoHeaderControls() {
  const { t, locale } = useLanguage();
  const pathname = usePathname();
  const zh = locale === "zh-CN";
  const [presence, setPresence] = useState<PresenceState | null>(null);
  const [countdown, setCountdown] = useState(0);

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

  useEffect(() => {
    const TABS_KEY = "torchcode_demo_active_tabs";
    const tabId = `t_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`;
    const syncTab = (remove: boolean): number => {
      try {
        const now = Date.now();
        const raw = window.localStorage.getItem(TABS_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        const tabs: Record<string, number> = {};
        if (parsed && typeof parsed === "object") {
          for (const [k, ts] of Object.entries(parsed)) {
            if (typeof ts === "number" && now - ts < 90_000) tabs[k] = ts;
          }
        }
        if (remove) {
          delete tabs[tabId];
        } else {
          tabs[tabId] = now;
        }
        window.localStorage.setItem(TABS_KEY, JSON.stringify(tabs));
        return Object.keys(tabs).length;
      } catch {
        return remove ? 0 : 1;
      }
    };

    syncTab(false);
    const initial = window.setTimeout(() => {
      void sendHeartbeat();
    }, 0);
    const timer = window.setInterval(() => {
      syncTab(false);
      if (!document.hidden) void sendHeartbeat();
    }, 45_000);
    const onVisible = () => {
      syncTab(false);
      if (!document.hidden) void sendHeartbeat();
    };
    const onBeforeUnload = () => {
      const remaining = syncTab(true);
      if (remaining > 0) return;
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
      window.clearTimeout(initial);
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

  const isFull = presence !== null && !presence.admitted;
  const portalTarget = typeof document !== "undefined" ? document.body : null;
  const onLounge = pathname === "/lounge";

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
          href="/lounge"
          className={`demo-lounge-btn${onLounge ? " is-active" : ""}`}
        >
          <MessageSquare size={14} aria-hidden="true" />
          <span>{t("聊天室")}</span>
        </Link>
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
    </>
  );
}
