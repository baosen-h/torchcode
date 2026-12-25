"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import { playSfx } from "@/lib/sound-engine";

export function VisualAssetPager({
  page,
  totalPages,
  totalItems,
  pageSize,
  onChange,
  label,
}: {
  page: number;
  totalPages: number;
  totalItems: number;
  pageSize: number;
  onChange: (nextPage: number) => void;
  label?: string;
}) {
  const { locale } = useLanguage();
  const zh = locale === "zh-CN";

  if (totalPages <= 1) return null;

  const safePage = Math.max(1, Math.min(totalPages, page));
  const start = (safePage - 1) * pageSize + 1;
  const end = Math.min(totalItems, safePage * pageSize);

  const pages: (number | "ellipsis")[] = [];
  for (let p = 1; p <= totalPages; p += 1) {
    const isEdge = p === 1 || p === totalPages;
    const isNear = Math.abs(p - safePage) <= 1;
    if (isEdge || isNear) {
      pages.push(p);
    } else if (pages[pages.length - 1] !== "ellipsis") {
      pages.push("ellipsis");
    }
  }

  function go(next: number) {
    const clamped = Math.max(1, Math.min(totalPages, next));
    if (clamped === safePage) return;
    playSfx("tick");
    onChange(clamped);
  }

  return (
    <nav
      className="visual-pager"
      aria-label={label || (zh ? "资产分页导航" : "Asset pagination")}
    >
      <span className="visual-pager-meta">
        {zh
          ? `显示第 ${start}–${end} 项 · 共 ${totalItems} 项（第 ${safePage} / ${totalPages} 页）`
          : `Showing ${start}–${end} of ${totalItems} · Page ${safePage} / ${totalPages}`}
      </span>
      <div className="visual-pager-controls">
        <button
          type="button"
          className="visual-pager-btn"
          disabled={safePage <= 1}
          onClick={() => go(safePage - 1)}
          aria-label={zh ? "上一页" : "Previous page"}
        >
          <ChevronLeft size={14} />
          <span>{zh ? "上一页" : "Prev"}</span>
        </button>

        <div className="visual-pager-pages">
          {pages.map((entry, index) =>
            entry === "ellipsis" ? (
              <span key={`e-${index}`} className="visual-pager-ellipsis" aria-hidden="true">
                …
              </span>
            ) : (
              <button
                key={entry}
                type="button"
                className={`visual-pager-num${entry === safePage ? " is-active" : ""}`}
                aria-current={entry === safePage ? "page" : undefined}
                onClick={() => go(entry)}
              >
                {entry}
              </button>
            ),
          )}
        </div>

        <button
          type="button"
          className="visual-pager-btn"
          disabled={safePage >= totalPages}
          onClick={() => go(safePage + 1)}
          aria-label={zh ? "下一页" : "Next page"}
        >
          <span>{zh ? "下一页" : "Next"}</span>
          <ChevronRight size={14} />
        </button>
      </div>
    </nav>
  );
}
