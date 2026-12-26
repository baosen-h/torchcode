"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import { playSfx } from "@/lib/sound-engine";

export type VisualCategoryOption<T extends string> = {
  id: T;
  label: string;
};

export function VisualCategoryPager<T extends string>({
  categories,
  activeId,
  onChange,
  label,
}: {
  categories: readonly VisualCategoryOption<T>[];
  activeId: T;
  onChange: (nextId: T) => void;
  label?: string;
}) {
  const { locale } = useLanguage();
  const zh = locale === "zh-CN";

  if (categories.length <= 1) return null;

  const activeIdx = Math.max(0, categories.findIndex((c) => c.id === activeId));
  const prevCat = activeIdx > 0 ? categories[activeIdx - 1] : null;
  const nextCat = activeIdx < categories.length - 1 ? categories[activeIdx + 1] : null;
  const activeCat = categories[activeIdx];

  function go(nextId: T) {
    if (nextId === activeId) return;
    playSfx("tick");
    onChange(nextId);
    const tabsEl = document.querySelector(".visual-studio-tabs");
    if (tabsEl) {
      tabsEl.scrollIntoView({ behavior: "smooth", block: "start" });
    } else {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  return (
    <nav
      className="visual-pager"
      aria-label={label || (zh ? "底部分类切换" : "Bottom category switcher")}
    >
      <span className="visual-pager-meta">
        {zh
          ? `第 ${activeIdx + 1} / ${categories.length} 页 · ${activeCat.label}`
          : `Page ${activeIdx + 1} / ${categories.length} · ${activeCat.label}`}
      </span>

      <div className="visual-pager-controls">
        <button
          type="button"
          className="visual-pager-btn"
          disabled={!prevCat}
          title={prevCat ? (zh ? `上一页：${prevCat.label}` : `Previous: ${prevCat.label}`) : undefined}
          onClick={() => prevCat && go(prevCat.id)}
          aria-label={zh ? "上一页" : "Previous category"}
        >
          <ChevronLeft size={14} />
          <span>{zh ? "上一页" : "Prev"}</span>
        </button>

        <div className="visual-pager-pages">
          {categories.map((cat, idx) => {
            const isActive = cat.id === activeId;
            return (
              <button
                key={cat.id}
                type="button"
                className={`visual-pager-num${isActive ? " is-active" : ""}`}
                aria-current={isActive ? "page" : undefined}
                title={cat.label}
                onClick={() => go(cat.id)}
              >
                {categories.length <= 7 ? cat.label : idx + 1}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="visual-pager-btn"
          disabled={!nextCat}
          title={nextCat ? (zh ? `下一页：${nextCat.label}` : `Next: ${nextCat.label}`) : undefined}
          onClick={() => nextCat && go(nextCat.id)}
          aria-label={zh ? "下一页" : "Next category"}
        >
          <span>{zh ? "下一页" : "Next"}</span>
          <ChevronRight size={14} />
        </button>
      </div>
    </nav>
  );
}
