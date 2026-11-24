"use client";

import { useLanguage } from "@/lib/i18n";
import { LoaderCircle } from "lucide-react";

export function LoadingState() {
  const { t } = useLanguage();
  return <div className="loading-state" role="status"><LoaderCircle className="agent-spinner" size={16} aria-hidden="true" />{t("加载中…")}</div>;
}

export function DialogLoading() {
  const { t } = useLanguage();
  return <div className="dialog-loading" role="status"><LoaderCircle className="agent-spinner" size={16} aria-hidden="true" />{t("加载中…")}</div>;
}
