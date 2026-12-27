"use client";

import Link from "next/link";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Braces,
  ChartNoAxesColumn,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Database,
  GitBranch,
  Globe,
  Network,
  PanelsTopLeft,
  Play,
  Search,
  Sparkles,
} from "lucide-react";
import type architectureData from "@/lib/architecture-map.json";
import { useLanguage } from "@/lib/i18n";
import { studyPlanPath } from "@/lib/study-plans";
import { useLibraryIdentity } from "./library-provider";

const icons = {
  gateway: Globe,
  web: PanelsTopLeft,
  api: Braces,
  database: Database,
  runner: Network,
  agents: Sparkles,
};
const destinations: Record<string, { href: string; label: string }> = {
  web: { href: "/problems", label: "打开题库" },
  api: { href: "/architecture/database?domain=accounts", label: "查看账户数据" },
  database: { href: "/architecture/database", label: "查看数据库设计" },
  runner: { href: "/environments", label: "打开运行环境" },
  agents: { href: "/documents", label: "打开文档库" },
};

type ArchitectureMap = typeof architectureData;
type ArchitectureNode = ArchitectureMap["requestPath"][number];
type ArchitectureChange = ArchitectureMap["changes"][number];

function inferChangeTags(id: string): string[] {
  const lower = id.toLowerCase();
  const tags: string[] = [];
  if (/(ui|modal|layout|theme|haulix|harborline|home|cockpit|radix)/.test(lower)) tags.push("UI");
  if (/(theme|dark|light|harborline|haulix)/.test(lower)) tags.push("Theme");
  if (/(project|wsl|runsh|env)/.test(lower)) tags.push("Projects");
  if (/(doc|pdf|bookshelf|notes|webai)/.test(lower)) tags.push("Docs");
  if (/(ssr|perf|speed|gzip|cache|sqlite|db)/.test(lower)) tags.push("Perf");
  if (!tags.length) tags.push("Core");
  return tags.slice(0, 3);
}

function splitSummaryPreview(text: string): { lead: string; bullets: string[] } {
  const numbered = text.split(/(?=(?:^|[：:;；\s])\d+\)\s*)/).map((s) => s.trim()).filter(Boolean);
  if (numbered.length >= 2) {
    return {
      lead: numbered[0].replace(/[：:]$/, ""),
      bullets: numbered.slice(1).map((item) => item.replace(/^[;；]\s*/, "").replace(/[;；]$/, "")),
    };
  }
  return { lead: text, bullets: [] };
}

const INITIAL_CHANGE_LIMIT = 12;

function ArchitectureChangelog({ allChanges }: { allChanges: ArchitectureChange[] }) {
  const { t, locale } = useLanguage();
  const [query, setQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(INITIAL_CHANGE_LIMIT);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const search = query.trim().toLocaleLowerCase();
  const changes = allChanges.filter((change) =>
    [change.date, change.problemKey, ...Object.values(change.title), ...Object.values(change.summary)].some((value) =>
      value.toLocaleLowerCase().includes(search),
    ),
  );
  const visibleChanges = search ? changes : changes.slice(0, visibleCount);
  const remainingCount = Math.max(0, changes.length - visibleChanges.length);

  function toggleExpanded(id: string) {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  return (
    <section className="architecture-changelog" id="changes">
      <div className="architecture-section-heading">
        <h2>
          <GitBranch size={19} aria-hidden="true" />
          {t("最近的实现变更")}
          <span className="architecture-change-count">({changes.length})</span>
        </h2>
        <label className="search-field architecture-change-search">
          <Search size={15} />
          <input
            type="search"
            aria-label={t("搜索实现变更")}
            placeholder={t("搜变更、技术或日期")}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setVisibleCount(INITIAL_CHANGE_LIMIT);
            }}
          />
        </label>
      </div>
      <div className="architecture-change-list" tabIndex={0} aria-label={t("实现变更列表")}>
        {!visibleChanges.length && <p className="muted" role="status">{t("没有匹配的实现变更。")}</p>}
        {visibleChanges.map((change) => {
          const biLocale = locale === "zh-CN" ? "zh-CN" : "en";
          const tags = inferChangeTags(change.id);
          const parsed = splitSummaryPreview(change.summary[biLocale]);
          const isExpanded = Boolean(expandedIds[change.id]);
          const hasDetails = parsed.bullets.length > 0 || parsed.lead.length > 130;
          return (
            <article className="architecture-change" key={change.id}>
              <div className="architecture-change-meta">
                <time dateTime={change.date}>{change.date}</time>
                <div className="architecture-change-tags">
                  {tags.map((tag) => <span key={tag} className="architecture-change-tag">{tag}</span>)}
                </div>
              </div>
              <div className="architecture-change-body">
                <h3>
                  <Link
                    className="architecture-change-link"
                    prefetch={false}
                    href={"/problems/" + encodeURIComponent(change.problemId) + "?returnTo=" + encodeURIComponent("/architecture#changes")}
                  >
                    {change.title[biLocale]}
                  </Link>
                </h3>
                <p className={isExpanded ? "" : "is-clamped"}>{parsed.lead}</p>
                {isExpanded && parsed.bullets.length > 0 && (
                  <ul className="architecture-change-bullets">
                    {parsed.bullets.map((bullet, idx) => <li key={idx}>{bullet}</li>)}
                  </ul>
                )}
                <div className="architecture-change-links">
                  {hasDetails && (
                    <button
                      type="button"
                      className="text-button architecture-expand-btn"
                      onClick={() => toggleExpanded(change.id)}
                    >
                      {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                      {isExpanded
                        ? (locale === "zh-CN" ? "收起技术细节" : "Hide details")
                        : (locale === "zh-CN" ? "展开技术细节" : "Technical details")}
                    </button>
                  )}
                  <Link
                    className="architecture-quality-link"
                    href={"/architecture/quality?release=" + encodeURIComponent(change.id)}
                    prefetch={false}
                  >
                    {locale === "zh-CN" ? "查看此版本实测" : "View release measurements"}
                  </Link>
                  <Link
                    className="architecture-quality-link"
                    prefetch={false}
                    href={"/problems/" + encodeURIComponent(change.problemId) + "?returnTo=" + encodeURIComponent("/architecture#changes")}
                  >
                    {locale === "zh-CN" ? "去练配套题 →" : "Practice linked problem →"}
                  </Link>
                </div>
              </div>
            </article>
          );
        })}
        {remainingCount > 0 && (
          <div className="architecture-load-more-row">
            <button
              type="button"
              className="button"
              onClick={() => setVisibleCount((prev) => prev + 24)}
            >
              {locale === "zh-CN"
                ? `展开更多历史变更（剩余 ${remainingCount} 条）`
                : `Show more changes (${remainingCount} remaining)`}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

export function ArchitectureOverview({ architecture }: { architecture: ArchitectureMap }) {
  const { t, locale } = useLanguage();
  const { account } = useLibraryIdentity();
  const isGuest = account?.role === "guest";
  const biLocale = locale === "zh-CN" ? "zh-CN" : "en";
  const search = useSearchParams();
  const [animationRun, setAnimationRun] = useState(0);
  const [expandedFileNodes, setExpandedFileNodes] = useState<Record<string, boolean>>({});
  const selectedId = search.get("node") ?? "api";
  const active =
    [...architecture.requestPath, ...architecture.services].find((node) => node.id === selectedId) ??
    architecture.requestPath[2];
  const isFilesExpanded = Boolean(expandedFileNodes[active.id]);
  const FILE_PREVIEW_LIMIT = 6;
  const visiblePaths = isFilesExpanded ? active.paths : active.paths.slice(0, FILE_PREVIEW_LIMIT);
  const hiddenFileCount = Math.max(0, active.paths.length - FILE_PREVIEW_LIMIT);

  const destination = destinations[active.id];

  function renderNode(node: ArchitectureNode) {
    const Icon = icons[node.id as keyof typeof icons];
    return (
      <Link
        className="architecture-node"
        href={"/architecture?node=" + node.id}
        scroll={false}
        aria-current={node.id === active.id ? "location" : undefined}
        aria-controls="architecture-node-detail"
      >
        <Icon size={21} strokeWidth={1.6} aria-hidden="true" />
        <span><strong>{node.name}</strong><small>{node.role[biLocale]}</small></span>
      </Link>
    );
  }

  return (
    <main className="architecture-page">
      <div className="architecture-content">
        <header className="architecture-heading">
          <div>
            <h1>{t("网站架构")}</h1>
            <p>{t("从浏览器到数据、判题与 AI，点开节点查看它在 TorchCode 里负责什么。")}</p>
          </div>
          <div className="architecture-heading-actions">
            {!isGuest && (
              <>
                <Link className="button" href="/architecture/standards">
                  <Braces size={16} />{locale === "zh-CN" ? "标准与透明流程" : "Standards and transparency"}
                </Link>
                <Link className="button" href="/architecture/quality">
                  <ChartNoAxesColumn size={16} />{locale === "zh-CN" ? "质量实测" : "Quality measurements"}
                </Link>
                <Link className="button" href="/architecture/database">
                  <Database size={16} />{t("数据库设计")}
                </Link>
              </>
            )}
            <Link className="button" href="/problems">
              <ArrowLeft size={16} />{t("返回题库")}
            </Link>
          </div>
        </header>
        <section className="architecture-board" aria-label={t("TorchCode 架构图")}>
          <div className="architecture-flow">
            <div className="architecture-route-heading">
              <div className="architecture-flow-label">
                <span className="architecture-tier-badge">01</span>
                <Globe size={14} aria-hidden="true" />
                {t("请求入口与网关")}
              </div>
              <button type="button" className="text-button" onClick={() => setAnimationRun((run) => run + 1)}>
                <Play size={13} />{t("重播请求路径")}
              </button>
            </div>
            <ol className="architecture-route">
              {architecture.requestPath.map((node, index) => (
                <li key={node.id}>
                  {renderNode(node)}
                  {index < architecture.requestPath.length - 1 && (
                    <span className="architecture-step-arrow" data-step={index} aria-hidden="true">
                      <ChevronRight
                        key={animationRun}
                        size={16}
                        strokeWidth={1.9}
                        className="architecture-step-chevron"
                      />
                    </span>
                  )}
                </li>
              ))}
            </ol>

            {/* Clean centered dispatch bridge separating Tier 01 Gateway from Tier 02 Execution */}
            <div
              className={`architecture-dispatch-bridge${animationRun > 0 ? " is-pulsed" : ""}`}
              key={`bridge-${animationRun}`}
              aria-hidden="true"
            >
              <span className="architecture-bridge-rule" />
              <div className="architecture-dispatch-bar">
                <span className="architecture-tier-badge">02</span>
                <ArrowDown size={13} strokeWidth={2} className="architecture-bridge-arrow" />
                <span className="architecture-dispatch-pill">
                  {t("核心执行层 · FastAPI 统一调度至数据存储、判题沙箱与 AI 服务")}
                </span>
              </div>
              <span className="architecture-bridge-rule" />
            </div>

            <ul className="architecture-services">
              {architecture.services.map((node) => <li key={node.id}>{renderNode(node)}</li>)}
            </ul>
          </div>
          <div className="architecture-detail" id="architecture-node-detail" aria-live="polite">
            <div className="architecture-detail-content" key={active.id}>
              <span>{active.role[biLocale]}</span>
              <h2>{active.name}</h2>
              <p>{active.description[biLocale]}</p>
              {active.paths.length > 0 && (
                <div className="architecture-files-wrap">
                  <div className="architecture-files" aria-label={t("代码位置")}>
                    {visiblePaths.map((path) => <code key={path}>{path}</code>)}
                  </div>
                  {hiddenFileCount > 0 && (
                    <button
                      type="button"
                      className="text-button architecture-expand-btn"
                      onClick={() =>
                        setExpandedFileNodes((prev) => ({ ...prev, [active.id]: !isFilesExpanded }))
                      }
                    >
                      {isFilesExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                      {isFilesExpanded
                        ? (locale === "zh-CN" ? "收起文件列表" : "Show fewer files")
                        : (locale === "zh-CN" ? `展开全部 ${active.paths.length} 个文件（+${hiddenFileCount}）` : `Show all ${active.paths.length} files (+${hiddenFileCount})`)}
                    </button>
                  )}
                </div>
              )}
              {destination && (
                <Link className="architecture-node-link" href={destination.href}>
                  {t(destination.label)}<ArrowRight size={16} />
                </Link>
              )}
            </div>
          </div>
        </section>
        {!isGuest && (
          <>
            <ArchitectureChangelog allChanges={architecture.changes} />
            <Link className="architecture-course" href={studyPlanPath(architecture.coursePlanId)}>
              <BookOpen size={22} aria-hidden="true" />
              <span>{t("从零搭建 TorchCode")}</span>
              <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </>
        )}
      </div>
    </main>
  );
}
