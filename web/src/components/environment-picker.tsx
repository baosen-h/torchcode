"use client";

import { useLanguage } from "@/lib/i18n";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Settings2 } from "lucide-react";
import { api } from "@/lib/api";
import { RuntimeSelection } from "@/lib/runtime";

let cachedSelection: { value: RuntimeSelection; at: number } | null = null;
const CACHE_TTL_MS = 60_000;

export function EnvironmentPicker() {
  const { t } = useLanguage();
  const pathname = usePathname();
  const parameters = useSearchParams();
  const [runtime, setRuntime] = useState<RuntimeSelection | null>(() =>
    cachedSelection && Date.now() - cachedSelection.at < CACHE_TTL_MS ? cachedSelection.value : null
  );
  useEffect(() => {
    if (cachedSelection && Date.now() - cachedSelection.at < CACHE_TTL_MS) return;
    const controller = new AbortController();
    void api<RuntimeSelection>("/environments/current", { signal: controller.signal })
      .then((value) => {
        if (controller.signal.aborted) return;
        cachedSelection = { value, at: Date.now() };
        setRuntime(value);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);
  const returnTo = pathname + (parameters.size ? `?${parameters}` : "");
  const taskId = pathname.match(/^\/problems\/([A-Za-z0-9_-]+)$/)?.[1];
  const torchTag = runtime?.selected.has_torch ? " · torch" : "";
  return <Link className={`runtime-picker ${runtime?.error ? "text-error" : ""}`} href={`/environments?returnTo=${encodeURIComponent(returnTo)}${taskId ? `&taskId=${encodeURIComponent(taskId)}` : ""}`} title={runtime?.error || t("切换运行环境或安装依赖")}>
    <Settings2 size={13} /><span>{t("环境：{0}", (runtime?.selected.name ? t(runtime.selected.name) : "") || t("加载中…"))}{torchTag}</span>
  </Link>;
}
