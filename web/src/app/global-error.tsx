"use client";

import Link from "next/link";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="zh-CN" data-theme="dark">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          padding: "24px",
          background: "#0d0e11",
          color: "#f4f4f5",
          fontFamily: "system-ui, -apple-system, sans-serif",
        }}
      >
        <main
          id="main-content"
          role="alert"
          style={{
            maxWidth: "460px",
            width: "100%",
            padding: "28px",
            borderRadius: "16px",
            border: "1px solid #2b2d36",
            background: "#15161b",
            display: "grid",
            gap: "12px",
          }}
        >
          <span style={{ color: "#ed8939", fontWeight: 700, fontSize: "13px", letterSpacing: "0.08em" }}>
            TORCHCODE · RECOVERY
          </span>
          <h1 style={{ margin: 0, fontSize: "20px" }}>应用遇到意外错误</h1>
          <p style={{ margin: 0, color: "#a1a1aa", fontSize: "14px", lineHeight: 1.6 }}>
            {error?.message || "渲染层出现异常，点击下方按钮即可重新加载工作台。"}
          </p>
          <div style={{ display: "flex", gap: "10px", marginTop: "6px" }}>
            <button
              type="button"
              onClick={() => reset()}
              style={{
                padding: "9px 16px",
                borderRadius: "8px",
                border: 0,
                background: "#ed8939",
                color: "#fff",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              重新加载
            </button>
            <Link
              href="/"
              style={{
                padding: "9px 16px",
                borderRadius: "8px",
                border: "1px solid #30323c",
                background: "transparent",
                color: "#e4e4e7",
                fontSize: "14px",
                textDecoration: "none",
                display: "inline-flex",
                alignItems: "center",
              }}
            >
              返回首页
            </Link>
          </div>
        </main>
      </body>
    </html>
  );
}
