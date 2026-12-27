"use client";

import Link from "next/link";
import { useLanguage } from "@/lib/i18n";

export function NotFoundView() {
  const { t } = useLanguage();
  return (
    <main id="main-content" className="resilience-page">
      <div className="resilience-card">
        <span className="resilience-code">404</span>
        <h1>{t("页面未找到")}</h1>
        <p>
          {t("你访问的链接可能已移动、删除，或者拼写有误。你可以直接回到 TorchCode 工作台继续练习。")}
        </p>
        <div className="resilience-actions">
          <Link href="/" className="button button-primary">
            {t("返回总览")}
          </Link>
          <Link href="/problems" className="button">
            {t("浏览题库")}
          </Link>
        </div>
      </div>
    </main>
  );
}
