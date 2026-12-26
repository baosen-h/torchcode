"use client";

import Link from "next/link";
import { useEffect } from "react";
import { useLanguage } from "@/lib/i18n";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const { t } = useLanguage();

  useEffect(() => {
    console.error("[TorchCode AppError]", error);
  }, [error]);

  return (
    <main id="main-content" className="resilience-page">
      <div className="resilience-card" role="alert">
        <span className="resilience-code">ERROR</span>
        <h1>{t("页面加载出现异常")}</h1>
        <p>{t("刚刚的操作触发了未预期错误，你的练习草稿与数据不会丢失。你可以重试当前视图或返回首页。")}</p>
        {error.digest && (
          <code className="resilience-digest">Ref: {error.digest}</code>
        )}
        <div className="resilience-actions">
          <button type="button" className="button button-primary" onClick={() => reset()}>
            {t("重试当前页面")}
          </button>
          <Link href="/" className="button">
            {t("返回总览")}
          </Link>
        </div>
      </div>
    </main>
  );
}
