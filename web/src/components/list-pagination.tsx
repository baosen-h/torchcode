"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import { BoundedSelect } from "./bounded-select";

export function ListPagination({ label, summary, page, pageCount, onChange }: {
  label: string; summary: string; page: number; pageCount: number; onChange: (page: number) => void;
}) {
  const { t } = useLanguage();
  if (pageCount <= 1) return null;
  return (
    <nav className="list-pagination" aria-label={label}>
      <span className="muted" aria-live="polite">{summary}</span>
      <div className="pagination-controls">
        <button type="button" className="button" disabled={page === 1} onClick={() => onChange(page - 1)}>
          <ChevronLeft size={15} aria-hidden="true" />{t("上一页")}
        </button>
        <BoundedSelect label={t("跳转到页码")} value={String(page)} placeholder={t("输入页码搜索")}
          options={Array.from({ length: pageCount }, (_, index) => ({ value: String(index + 1), searchText: String(index + 1), label: t("第 {0} 页 / 共 {1} 页", index + 1, pageCount) }))}
          onChange={(value) => onChange(Number(value))} />
        <button type="button" className="button" disabled={page === pageCount} onClick={() => onChange(page + 1)}>
          {t("下一页")}<ChevronRight size={15} aria-hidden="true" />
        </button>
      </div>
    </nav>
  );
}
