"use client";

import { Search } from "lucide-react";
import { useLanguage } from "@/lib/i18n";

export function CategorySearch({ query, onChange }: { query: string; onChange: (query: string) => void }) {
  const { t } = useLanguage();
  const label = t("搜索分类");
  return (
    <label className="search-field category-search">
      <Search size={15} aria-hidden="true" />
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        value={query}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault(); }}
      />
    </label>
  );
}
