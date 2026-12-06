"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import { ErrorNotice } from "./ui";
import { ListPagination } from "./list-pagination";

type Result = { date: string; source_id: string; title: string; title_en: string; summary: string; summary_en: string };
type Results = { results: Result[]; total: number; page: number; page_count: number };

export function DailySearch() {
  const { t, locale } = useLanguage();
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [results, setResults] = useState<Results | null>(null);
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    if (!query.trim()) return () => controller.abort();
    const timer = setTimeout(() => {
      void api<Results>(`/daily/search?q=${encodeURIComponent(query.trim())}&page=${page}`, { signal: controller.signal })
        .then((data) => { if (!controller.signal.aborted) setResults(data); })
        .catch((failure) => { if (!controller.signal.aborted) setError(errorMessage(failure)); })
        .finally(() => { if (!controller.signal.aborted) setIsLoading(false); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, page]);

  function search(value: string) {
    setQuery(value);
    setPage(1);
    setResults(null);
    setError("");
    setIsLoading(!!value.trim());
  }

  return <section className="brief-search" aria-label={t("搜索往期见闻")}>
    <div className="brief-search-field"><Search size={18} aria-hidden="true" />
      <input ref={input} type="search" maxLength={100} value={query} aria-label={t("搜索往期见闻")}
        placeholder={t("搜索所有日期或主题关键词，如 2026-11、注意力、Python")}
        onChange={(event) => search(event.target.value)} />
      {query && <button type="button" className="icon-button" aria-label={t("清除搜索")}
        onClick={() => { search(""); input.current?.focus(); }}><X size={17} /></button>}
    </div>
    {!!query.trim() && <div className="brief-search-results" aria-busy={isLoading}>
      <p role="status">{isLoading ? t("正在搜索…") : error ? "" : t("找到 {0} 篇往期文章", results?.total ?? 0)}</p>
      <ErrorNotice message={error} />
      {!isLoading && !error && results?.total === 0 && <p className="muted">{t("没有匹配的日期或主题，请换个关键词。")}</p>}
      {!isLoading && !error && results?.results.map((entry) => <Link prefetch={false} key={`${entry.date}-${entry.source_id}`}
        href={`/daily/${encodeURIComponent(entry.date)}/${encodeURIComponent(entry.source_id)}`}>
        <span className="brief-kicker">{entry.date}</span>
        <strong>{locale === "en" ? entry.title_en : entry.title}</strong>
        <p>{locale === "en" ? entry.summary_en : entry.summary}</p>
      </Link>)}
      {!isLoading && !error && results && <ListPagination label={t("搜索结果翻页")} page={results.page} pageCount={results.page_count}
        summary={t("共 {0} 篇文章", results.total)} onChange={(next) => { setPage(next); setIsLoading(true); }} />}
    </div>}
  </section>;
}
