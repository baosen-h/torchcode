"use client";

import { ApiResponseError, errorMessage } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import { ErrorNotice } from "./ui";

export function ModelError({ error }: { error: unknown }) {
  const { t } = useLanguage();
  if (!error) return null;
  return <>
    <ErrorNotice message={errorMessage(error)} />
    {error instanceof ApiResponseError && error.rawResponse && <details className="agent-raw-pack">
      <summary>{t("查看原始返回")}</summary>
      <pre className="agent-config">{error.rawResponse}</pre>
      {error.truncated && <p className="muted">{t("返回内容过长，已截断。")}</p>}
    </details>}
  </>;
}
