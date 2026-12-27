"use client";

import Link from "next/link";
import { Activity, ArrowLeft, Archive, CheckCircle2, ExternalLink, GitCompareArrows, ShieldCheck } from "lucide-react";
import type registryData from "@/lib/standards-registry.json";
import { useLanguage } from "@/lib/i18n";
import { useEffect, useState } from "react";
import { MarkdownContent } from "./markdown-content";

type StandardsRegistry = typeof registryData;
type Standard = StandardsRegistry["items"][number];
export type StandardsReportObservation = {
  value: number;
  count?: number;
  successes?: number;
  failed?: string[];
  detail?: string;
};
export type StandardsReportSummary = {
  release: string;
  rubric: number;
  profile: string;
  chromium: string;
  runs: number;
  comparison_id?: string;
  dataset_sha256?: string;
  workflow_dataset?: string;
  environment?: Record<string, string | number>;
  results: Record<string, StandardsReportObservation | undefined>;
};
type LiveCheck = {
  standard_id: string;
  status: string;
  target: string;
  measured: Record<string, unknown>;
  priority_score: number;
  priority_band: string;
};
type LiveAudit = {
  audited_at: string;
  window_days: number;
  summary: { total_checks: number; pass: number; warn: number; fail: number; tracked_or_unmeasured: number };
  checks: LiveCheck[];
  priority_queue: { standard_id: string; status: string; priority_band: string; priority_score: number }[];
};

const allDomains = ["quality", "database", "automation", "ability", "process", "cost"];
const domainNames: Record<string, [string, string]> = {
  quality: ["质量与视觉体验", "Quality & Visual UX"], database: ["数据库与备份", "Database & Backup"], automation: ["自动化与交付", "Automation & Delivery"],
  cost: ["模型成本", "Model cost"], ability: ["学习发现与分类", "Discovery & Taxonomy"], process: ["治理流程", "Governance process"],
};

function statusLabel(item: Standard, live: LiveCheck | undefined, zh: boolean) {
  if (item.status === "archived") return zh ? "已封存" : "Archived";
  if (live) {
    if (live.status === "PASS") return zh ? "实时通过" : "Live PASS";
    if (live.status === "WARN") return zh ? `待优化 ${live.priority_band}` : `WARN ${live.priority_band}`;
    if (live.status === "FAIL") return zh ? `未达标 ${live.priority_band}` : `FAIL ${live.priority_band}`;
    return zh ? "已记录" : live.status;
  }
  return zh ? "当前标准" : "Active";
}

function liveMetricSummary(live: LiveCheck, zh: boolean) {
  const m = live.measured;
  switch (live.standard_id) {
    case "ai-interactive-reliability":
      if (!Number(m.calls)) {
        return zh
          ? `近 ${m.window_days} 天暂无直连 API 调用（当前主要使用免 Key Web AI 流程）`
          : `No direct API calls in ${m.window_days}d (using key-free Web AI workflow)`;
      }
      return zh
        ? `近 ${m.window_days} 天交互成功率 ${Math.round(Number(m.success_rate || 0) * 1000) / 10}%（${m.succeeded ?? 0}/${m.calls}，截断 ${m.truncated ?? 0}）`
        : `${m.window_days}d interactive success ${Math.round(Number(m.success_rate || 0) * 1000) / 10}% (${m.succeeded ?? 0}/${m.calls}, ${m.truncated ?? 0} truncated)`;
    case "library-category-coverage":
      return zh
        ? `实测：${Math.round(Number(m.categorized_ratio || 0) * 1000) / 10}%（${m.categorized_custom_problems}/${m.total_custom_problems} 已归类）`
        : `Live: ${Math.round(Number(m.categorized_ratio || 0) * 1000) / 10}% (${m.categorized_custom_problems}/${m.total_custom_problems} categorized)`;
    case "taxonomy-health":
      return zh
        ? `实测：${m.total_categories} 个分类 · 空类 ${m.empty_categories} · 单题类 ${Math.round(Number(m.singleton_ratio || 0) * 1000) / 10}% · 双语 ${Math.round(Number(m.bilingual_complete_ratio || 0) * 1000) / 10}%`
        : `Live: ${m.total_categories} categories · ${m.empty_categories} empty · ${Math.round(Number(m.singleton_ratio || 0) * 1000) / 10}% singletons · ${Math.round(Number(m.bilingual_complete_ratio || 0) * 1000) / 10}% bilingual`;
    case "content-learnability-and-prompt":
      return zh
        ? `实测：文字墙 ${Math.round(Number(m.wall_of_text_ratio || 0) * 1000) / 10}% · 结构化 ${Math.round(Number(m.structured_ratio || 0) * 1000) / 10}% · 3级提示 ${Math.round(Number(m.complete_three_hints_ratio || 0) * 1000) / 10}% · Canvas图解 ${Math.round(Number(m.canvas_viz_ratio || 0) * 1000) / 10}%`
        : `Live: wall ${Math.round(Number(m.wall_of_text_ratio || 0) * 1000) / 10}% · structured ${Math.round(Number(m.structured_ratio || 0) * 1000) / 10}% · 3-hints ${Math.round(Number(m.complete_three_hints_ratio || 0) * 1000) / 10}% · canvas-viz ${Math.round(Number(m.canvas_viz_ratio || 0) * 1000) / 10}%`;
    case "canvas-animation-quality":
      return zh
        ? `实测：${m.all_gates_passed ?? 0}/${m.viz_problems ?? 0} 通过全门禁（${Math.round(Number(m.pass_ratio || 0) * 1000) / 10}%）· 焦点 ${Math.round(Number(m.visual_focus_ratio || 0) * 1000) / 10}% · 字幕对齐 ${Math.round(Number(m.caption_data_alignment_ratio || 0) * 1000) / 10}%`
        : `Live: ${m.all_gates_passed ?? 0}/${m.viz_problems ?? 0} pass all gates (${Math.round(Number(m.pass_ratio || 0) * 1000) / 10}%) · focus ${Math.round(Number(m.visual_focus_ratio || 0) * 1000) / 10}% · caption-sync ${Math.round(Number(m.caption_data_alignment_ratio || 0) * 1000) / 10}%`;
    case "ops-disk-headroom":
      return zh
        ? `实测：可用 ${m.free_percent}%（剩余 ${m.free_gb} GB / 共 ${m.total_gb} GB）`
        : `Live: ${m.free_percent}% free (${m.free_gb} GB / ${m.total_gb} GB)`;
    case "learning-discovery-flow":
      return zh
        ? `实测：${m.unseen_frontier_available} 个未探索新主题 · 近 14 天探索 ${m.new_topics_explored_14d} 个 · 零配额无压界面`
        : `Live: ${m.unseen_frontier_available} unseen topics ready · ${m.new_topics_explored_14d} explored in 14d · zero-quota UI`;
    case "db-rpo":
      return zh
        ? `实测：最近备份距今 ${m.latest_backup_age_minutes ?? "—"} 分钟（滚动保留 ${m.snapshot_count ?? 0} 份）`
        : `Live: latest backup ${m.latest_backup_age_minutes ?? "—"} min old (${m.snapshot_count ?? 0} snapshots)`;
    case "db-rto":
      return zh
        ? `实测：备份还原到 API 可用耗时 ${m.rto_seconds ?? "—"} 秒（integrity=${m.integrity_check ?? "—"}）`
        : `Live: restore-to-API RTO ${m.rto_seconds ?? "—"} s (integrity=${m.integrity_check ?? "—"})`;
    default:
      return `${live.status} · ${live.priority_band}`;
  }
}

function standardLink(path: string, zh: boolean) {
  if (path.startsWith("docs/")) return <span className="standards-doc-path">{path}</span>;
  return <a href={path} target="_blank" rel="noreferrer">{zh ? "外部依据" : "External source"}<ExternalLink size={12} /></a>;
}

function observationText(item: Standard, live: LiveCheck | undefined, currentReport: StandardsReportSummary | undefined, zh: boolean) {
  if (live) return liveMetricSummary(live, zh);
  const observation = currentReport?.results[item.id];
  if (observation) {
    if (observation.failed?.length || observation.detail) return zh ? "本次有失败，见原始报告" : "Failures in the current report";
    if (observation.successes !== undefined && observation.count) return `${observation.successes}/${observation.count}`;
    return String(observation.value) + (item.id.endsWith("-time") || item.id.endsWith("-desktop") || item.id.endsWith("-mobile") ? " ms" : "");
  }
  if (item.id.startsWith("db-")) return zh ? "仅部分负载有证据；完整验收未完成" : "Partial workload evidence; full acceptance incomplete";
  if (item.id.startsWith("cost-")) return zh ? "账本已记录；30篇统计样本未完成" : "Accounting implemented; 30-article evaluation pending";
  if (item.id.startsWith("ability-")) return zh ? "实现回归与一次真实调用；长期有效性待测" : "Regression checks and one live call; long-term validity pending";
  if (item.domain === "process") return zh ? "见本次对照、封存审计及公开证据" : "See the comparison, retirement audit and public evidence";
  return zh ? "未完成规定样本的正式测量" : "Required evaluation sample is incomplete";
}

function openStandardDocument(path: string) {
  const target = document.getElementById("doc-" + path);
  if (target instanceof HTMLDetailsElement) target.open = true;
}

export function StandardsOverview({
  registry,
  reports,
}: {
  registry: StandardsRegistry;
  reports: StandardsReportSummary[];
}) {
  const { locale } = useLanguage();
  const zh = locale === "zh-CN";
  const [documents, setDocuments] = useState<{ path: string; sha256: string; content: string }[]>([]);
  const [liveAudit, setLiveAudit] = useState<LiveAudit | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/evidence/documents.json", { signal: controller.signal }).then((response) => {
      if (!response.ok) throw new Error(String(response.status));
      return response.json();
    }).then(setDocuments).catch((failure) => { if (!controller.signal.aborted) setError(String(failure)); });
    void fetch("/api/standards/live", { signal: controller.signal }).then((response) => {
      if (!response.ok) return null;
      return response.json();
    }).then((payload) => { if (payload && !controller.signal.aborted) setLiveAudit(payload); }).catch(() => undefined);
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (!window.location.hash.startsWith("#doc-")) return;
    const target = document.getElementById(decodeURIComponent(window.location.hash.slice(1)));
    if (target instanceof HTMLDetailsElement) {
      target.open = true;
      target.scrollIntoView({ block: "start" });
    }
  }, [documents]);
  const liveById = new Map((liveAudit?.checks ?? []).map((item) => [item.standard_id, item]));
  const current = reports[0];
  const candidate = reports[1];
  const previous = current?.comparison_id && current.dataset_sha256 && current.environment && Object.keys(current.environment).length
    && current.runs > 0 && current.workflow_dataset && current.workflow_dataset === candidate?.workflow_dataset
    && current.runs === candidate.runs && current.comparison_id === candidate.comparison_id
    && current.rubric === candidate.rubric && current.dataset_sha256 === candidate.dataset_sha256
    && current.profile === candidate.profile && current.chromium === candidate.chromium
    && JSON.stringify(current.environment) === JSON.stringify(candidate.environment) ? candidate : undefined;
  return <main className="architecture-page standards-page">
    <div className="architecture-content">
      <Link className="architecture-back" href="/architecture"><ArrowLeft size={16} />{zh ? "网站架构" : "Site architecture"}</Link>
      <header className="architecture-heading standards-heading">
        <div><h1>{zh ? "标准登记册" : "Standards registry"}</h1>
          <p>{zh ? "把目标、证据、边界、封存和下一次优化方向放在同一处。当前标准不把已满分项目继续当作优化分。" :
            "Keep targets, evidence, scope, retirement, and the next optimization direction in one place. Saturated checks leave the active optimization set."}</p></div>
        <span className="standards-version">v{registry.version} · {registry.updated}</span>
      </header>

      <section className="style-north-star" aria-labelledby="style-north-star-heading">
        <div className="style-north-star-head">
          <strong id="style-north-star-heading">{zh ? "TorchCode 设计总则 · 简短清晰（Short & Clear）" : "TorchCode Style North Star · Short & Clear"}</strong>
          <a href="#doc-docs/ui-and-speed-standard.md" onClick={() => openStandardDocument("docs/ui-and-speed-standard.md")}>
            {zh ? "完整规范 →" : "Full standard →"}
          </a>
        </div>
        <ul className="style-north-star-grid">
          <li><strong>{zh ? "1 屏 1 焦点" : "One focus"}</strong><span>{zh ? "能 1 行说清不写 3 行；顶栏 <= 6 项，下拉 <= 15 项，零重复入口" : "1 line over 3; top nav <= 6, selects <= 15, zero duplicate CTAs"}</span></li>
          <li><strong>{zh ? "单一主按钮" : "1 Primary CTA"}</strong><span>{zh ? "每屏最多 1 个暖橙主按钮；AI 路线、侧栏、高级配置按需展开" : "Max 1 warm-amber CTA per screen; AI & inspector drawers on demand"}</span></li>
          <li><strong>{zh ? "列表优于卡片" : "Lists > Cards"}</strong><span>{zh ? "宽幅表格/列表 <= 6 列，删空列与重复删除列，拒绝窄卡片胶囊堆砌" : "Clean wide lists <= 6 cols, no blank/delete-spam cols or pill soup"}</span></li>
          <li><strong>{zh ? "统一平面框架" : "Unified PageShell"}</strong><span>{zh ? "平静深色平面（#141417 / #1b1b1f），贴右 6px 隐形滚动条，桌面 < 180 ms" : "Calm flat dark surfaces, flush right-edge 6px scrollbar, < 180 ms desktop"}</span></li>
        </ul>
      </section>

      {liveAudit && <section className="standards-live-board" aria-labelledby="standards-live-heading">
        <header>
          <h2 id="standards-live-heading"><Activity size={18} />{zh ? "实时标准算分看板" : "Live standards scorecard"}</h2>
          <p>{zh
            ? `自动计算 ${liveAudit.summary.total_checks} 项运行标准：${liveAudit.summary.pass} 通过 · ${liveAudit.summary.warn} 待优化 · ${liveAudit.summary.fail} 未达标`
            : `Auto-calculated ${liveAudit.summary.total_checks} live standards: ${liveAudit.summary.pass} PASS · ${liveAudit.summary.warn} WARN · ${liveAudit.summary.fail} FAIL`}</p>
        </header>
        <div className="standards-live-grid">
          {liveAudit.checks.map((check) => <a key={check.standard_id} href={`#${check.standard_id}`} className={`standards-live-card standards-live-${check.status.toLowerCase()}`}>
            <div className="standards-live-card-top">
              <strong>{check.standard_id}</strong>
              <span className={`standards-pill standards-pill-${check.status.toLowerCase()}`}>{check.status}{check.priority_score > 0 ? ` · ${check.priority_band} (${check.priority_score})` : ""}</span>
            </div>
            <p>{liveMetricSummary(check, zh)}</p>
          </a>)}
        </div>
      </section>}

      <section className="standards-process" aria-labelledby="standards-process-heading">
        <header><h2 id="standards-process-heading"><ShieldCheck size={18} />{zh ? "透明流程" : "Transparent process"}</h2>
          <p>{zh ? "每次更新都必须有固定前版、同口径实测、差异解释和未测范围。" : "Every update requires a frozen previous release, like-for-like measurements, a difference explanation, and explicit unmeasured scope."}</p></header>
        <ol>{registry.process.map((step, index) => <li key={step.en}><b>{index + 1}</b><span>{step[zh ? "zh-CN" : "en"]}</span></li>)}</ol>
      </section>

      <section className="standards-comparison" aria-labelledby="standards-comparison-heading">
        <header><h2 id="standards-comparison-heading"><GitCompareArrows size={18} />{zh ? "本次版本对照" : "This release comparison"}</h2>
          <p>{current && previous ? `${previous.release} → ${current.release} · ${current.comparison_id ?? "no comparison id"}` : (zh ? "缺少同口径前版，速度指数保持横线。" : "No like-for-like previous report; the speed index remains blank.")}</p></header>
        <div className="standards-comparison-grid">
          {(["library-desktop", "problem-desktop", "library-mobile", "problem-mobile"] as const).map((id) => {
            const before = previous?.results[id]?.value;
            const after = current?.results[id]?.value;
            const delta = before && after ? ((after / before - 1) * 100).toFixed(1) : "—";
            const direction = before && after ? (after < before ? "better" : after > before ? "worse" : "same") : "unknown";
            return <article key={id}><span>{id}</span><strong>{before ?? "—"} → {after ?? "—"} ms</strong><small data-direction={direction}>{delta === "—" ? "—" : `${Number(delta) > 0 ? "+" : ""}${delta}%`}</small></article>;
          })}
        </div>
        <p className="standards-note">{zh ? "只有同一测量协议、数据集、浏览器、环境与比较标识才允许显示前后差异；缺一项就标为未比较。" : "A before/after delta is shown only when protocol, dataset, browser, environment, and comparison ID match."}</p>
      </section>

      {(() => {
        const activeDomains = allDomains.filter((d) => registry.items.some((item) => item.domain === d && item.status === "active"));
        return <>
          <div className="standards-domain-tabs" role="list" aria-label={zh ? "标准领域" : "Standard domains"}>
            {activeDomains.map((domain) => <a key={domain} href={`#standards-${domain}`}>{domainNames[domain][zh ? 0 : 1]}</a>)}
          </div>
          {activeDomains.map((domain) => <section className="standards-domain" id={`standards-${domain}`} key={domain}>
            <header><h2>{domainNames[domain][zh ? 0 : 1]}</h2><span>{registry.items.filter((item) => item.domain === domain && item.status === "active").length} {zh ? "项当前标准" : "active standards"}</span></header>
            <div className="standards-table-scroll"><table><thead><tr><th>{zh ? "状态" : "Status"}</th><th>{zh ? "标准" : "Standard"}</th><th>{zh ? "目标" : "Target"}</th><th>{zh ? "验收方法" : "Evidence method"}</th><th>{zh ? "来源" : "Source"}</th></tr></thead>
              <tbody>{registry.items.filter((item) => item.domain === domain && item.status === "active").map((item) => {
                const live = liveById.get(item.id);
                const pillClass = live ? `standards-status-${live.status.toLowerCase()}` : `standards-status-${item.status}`;
                return <tr key={item.id} id={item.id}>
                  <td><span className={`standards-status ${pillClass}`}>{item.status === "archived" ? <Archive size={13} /> : <CheckCircle2 size={13} />}{statusLabel(item, live, zh)}</span></td>
                  <th scope="row"><strong>{item.title[zh ? "zh-CN" : "en"]}</strong><small>{item.id}</small><em>{observationText(item, live, current, zh)}</em></th>
                  <td>{item.target}</td><td>{item.method}</td><td><a href={"#doc-" + item.source} onClick={() => openStandardDocument(item.source)}>{zh ? "标准原文" : "Original standard"}</a>{standardLink(item.source, zh)}</td>
                </tr>;
              })}</tbody></table></div>
          </section>)}
        </>;
      })()}
      <details className="standards-domain standards-archive"><summary><Archive size={16} /> {zh ? "已封存的满分项与替代项" : "Archived saturated & superseded checks"} · {registry.items.filter((item) => item.status === "archived").length}</summary>
        <p className="standards-note">{zh ? "以下项目退出当前优化列表与评分，历史记录保留。满分只适用于该固定样本；后续使用替代标准，不再把这些通过率作为新进步。" :
          "These checks leave active optimization and scoring. Historical evidence remains. Full marks apply only to the frozen sample; future work uses successor criteria."}</p>
        {registry.items.filter((item) => item.status === "archived").map((item) => <article className="standards-retired-item" key={item.id}>
          <h3>{item.title[zh ? "zh-CN" : "en"]}</h3><p>{item.reason} · {item.retired_at} · {item.target}</p>
          <p><a href={item.evidence}>{zh ? "封存证据" : "Retirement evidence"}</a> · <a href={"#" + item.replacement}>{zh ? "下一项验证：" : "Successor: "}{registry.items.find((entry) => entry.id === item.replacement)?.title[zh ? "zh-CN" : "en"]}</a></p>
        </article>)}
      </details>
      <section className="standards-domain" id="documents"><h2>{zh ? "所有标准与设计原文" : "Original standards and designs"}</h2>
        <p className="standards-note">{zh ? "这些是随本版发布的原文，包含范围限制与历史决策。SHA-256 可用于核对版本。" : "These are the exact documents shipped with this release, including limitations and historical decisions. SHA-256 identifies each revision."}</p>
        {error && <p role="alert">{error}</p>}
        {documents.map((document) => <details className="standards-document" id={"doc-" + document.path} key={document.path}>
          <summary>{document.path}</summary><small>SHA-256 · {document.sha256}</small><MarkdownContent preserveHeading>{document.content}</MarkdownContent>
        </details>)}
      </section>
      <section className="standards-disclosure"><h2>{zh ? "设计与架构披露" : "Design and architecture disclosure"}</h2>
        <p>{zh ? "实现变更、课程练习、评测数据集、数据库协议、生成提示词边界和模型用量标准都从架构页链接。账户密钥、私人代码、私人笔记和原始模型响应不公开；其余证据以可复现摘要、版本号、状态和报告路径公开。" :
          "Architecture changes, course exercises, measurement fixtures, database protocols, prompt boundaries, and model usage standards are linked from the architecture page. Keys, private code, private notes, and raw model responses stay private; other evidence is disclosed through reproducible summaries, versions, statuses, and report paths."}</p>
        <p><Link href="/architecture/quality">{zh ? "查看质量实测" : "View quality measurements"}</Link> · <Link href="/architecture/database">{zh ? "查看数据库标准" : "View database standards"}</Link> · <Link href="/architecture#changes">{zh ? "查看实现变更" : "View implementation changes"}</Link></p>
        <p><a href="/evidence/standards-registry.json">{zh ? "标准清单 JSON" : "Registry JSON"}</a> · <a href="/evidence/architecture-map.json">{zh ? "架构与版本清单" : "Architecture and releases"}</a> · <a href="/evidence/quality-course-v2.json">{zh ? "冻结性能数据集" : "Frozen performance fixture"}</a></p>
        <p><a href="/evidence/source/api/document_organization.py">{zh ? "文档两级分类与整理提示词" : "Document 2-level organizer & prompts"}</a> · <a href="/evidence/source/api/project_export.py">{zh ? "项目生成与导出管线" : "Project generation & export pipeline"}</a> · <a href="/evidence/source/scripts/measure_quality.py">{zh ? "完整测量方法" : "Measurement implementation"}</a> · <a href="/evidence/release-comparison.json">{zh ? "前后版本文件变更与证据" : "Before/after files and evidence"}</a></p>
      </section>
    </div>
  </main>;
}
