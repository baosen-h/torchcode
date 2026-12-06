"use client";

import { useMemo } from "react";
import type { Category } from "@/lib/api";
import { groupCategoriesByLayer } from "@/lib/categories";
import { useLanguage } from "@/lib/i18n";

export function CompactCategoryFilter({
  categories,
  value,
  onChange,
  className = "",
}: {
  categories: Category[];
  value: string;
  onChange: (categoryId: string) => void;
  className?: string;
}) {
  const { t, categoryLabel } = useLanguage();
  const grouped = useMemo(() => groupCategoriesByLayer(categories), [categories]);

  const activeDomainGroup = useMemo(() => {
    if (!value) return null;
    return (
      grouped.domains.find(
        (group) => group.category.id === value || group.children.some((child) => child.id === value),
      ) ?? null
    );
  }, [grouped, value]);

  const selectedDomainId = activeDomainGroup ? activeDomainGroup.category.id : value;

  return (
    <div className={`compact-cat-filter ${className}`.trim()}>
      <select
        className="field compact-cat-select"
        aria-label={t("按领域筛选")}
        value={selectedDomainId}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">{t("全部领域")}</option>
        {grouped.domains.map(({ category }) => (
          <option key={category.id} value={category.id}>
            {categoryLabel(category)}
          </option>
        ))}
        {grouped.tracks.length > 0 && (
          <optgroup label={t("来源专栏")}>
            {grouped.tracks.map((track) => (
              <option key={track.id} value={track.id}>
                {categoryLabel(track)}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      {activeDomainGroup && activeDomainGroup.children.length > 0 && (
        <div className="compact-cat-topics" role="group" aria-label={t("二级子类筛选")}>
          <button
            type="button"
            className={`project-pill ${value === activeDomainGroup.category.id ? "is-active" : ""}`}
            onClick={() => onChange(activeDomainGroup.category.id)}
          >
            {t("全部 {0}", categoryLabel(activeDomainGroup.category))}
          </button>
          {activeDomainGroup.children.map((child) => (
            <button
              key={child.id}
              type="button"
              className={`project-pill ${value === child.id ? "is-active" : ""}`}
              onClick={() => onChange(child.id)}
            >
              #{categoryLabel(child)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
