"use client";

import { isValidElement, useState, type ReactNode } from "react";
import { Copy } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ApiResponseError, errorMessage } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import { ErrorNotice } from "./ui";

function CopyResponse({ text, label }: { text: string; label: string }) {
  const { t } = useLanguage();
  const [feedback, setFeedback] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setFeedback(t("已复制"));
    } catch {
      setFeedback(t("复制失败，请选中文字手动复制。"));
    }
  }

  return <div className="agent-response-actions">
    <button type="button" className="button button-small" onClick={() => void copy()}><Copy size={14} />{label}</button>
    <span className="muted" role="status">{feedback}</span>
  </div>;
}

function ResponseCode({ children }: { children?: ReactNode }) {
  const { t } = useLanguage();
  const code = isValidElement<{ children?: ReactNode; className?: string }>(children) ? children.props : null;
  const text = typeof code?.children === "string" ? code.children.replace(/\n$/, "") : "";
  const isJson = code?.className === "language-json" || /^\s*[\[{]/.test(text);
  return <div className="agent-response-code">
    {text && <CopyResponse text={text} label={t(isJson ? "复制 JSON" : "复制代码")} />}
    <pre>{children}</pre>
  </div>;
}

function RawResponse({ error, startsOpen }: { error: ApiResponseError; startsOpen: boolean }) {
  const { t } = useLanguage();
  const [isRaw, setIsRaw] = useState(false);
  const output = error.rawResponse;
  const looksLikeJson = /^\s*\{\s*"/.test(output) && /\}\s*$/.test(output);
  return <details className="agent-raw-pack agent-response" open={startsOpen || undefined}>
    <summary>{t("查看原始返回")}</summary>
    <div className="agent-response-tools">
      <div className="agent-response-actions" role="group" aria-label={t("返回内容显示方式")}>
        <button type="button" className="button button-small" aria-pressed={!isRaw} onClick={() => setIsRaw(false)}>Markdown</button>
        <button type="button" className="button button-small" aria-pressed={isRaw} onClick={() => setIsRaw(true)}>{t("原文")}</button>
      </div>
      <CopyResponse text={output} label={t("复制完整返回")} />
    </div>
    {error.truncated && <p className="muted">{t("回复未完整接收，以下是已收到的内容。")}</p>}
    <div className="agent-response-scroll" tabIndex={0} aria-label={t("模型原始返回")}>
      {isRaw ? <pre className="agent-config">{output}</pre> : looksLikeJson
        ? <div className="markdown-body"><ResponseCode><code className="language-json">{output}</code></ResponseCode></div>
        : <div className="markdown-body preserve-heading">
          <ReactMarkdown skipHtml remarkPlugins={[remarkGfm]} components={{
            pre: ({ children }) => <ResponseCode>{children}</ResponseCode>,
            img: ({ alt }) => <span>{alt}</span>,
            a: ({ children }) => <span>{children}</span>,
          }}>{output}</ReactMarkdown>
        </div>}
    </div>
  </details>;
}

export function ModelError({ error, startsOpen = false }: { error: unknown; startsOpen?: boolean }) {
  if (!error) return null;
  return <>
    <ErrorNotice message={errorMessage(error)} />
    {error instanceof ApiResponseError && error.rawResponse && <RawResponse error={error} startsOpen={startsOpen} />}
  </>;
}
