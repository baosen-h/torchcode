"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowDown, ArrowLeft, ArrowUp, Minus } from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import architecture from "@/lib/architecture-map.json";
import data from "@/lib/quality-reports.json";
import rubric from "@/lib/quality-rubric.json";
import { BoundedSelect } from "@/components/bounded-select";
import registry from "@/lib/standards-registry.json";

type Observation = { value: number; count?: number; successes?: number; samples?: number[]; failed?: string[]; detail?: string; round_p75?: number[] };
type Report = { release: string; rubric: number; profile: string; date: string; chromium: string; runs: number;
  dataset_sha256?: string; environment?: Record<string, string | number>; comparison_id?: string; workflow_dataset?: string;
  results: Record<string, Observation | undefined> };
const reports: Report[] = data;
const releases = architecture.changes;
const archived = new Set(registry.items.filter((item) => item.status === "archived").map((item) => item.id));
const metrics = rubric.metrics.filter(([id]) => !archived.has(String(id))).map(([id, zh, en, unit]) => ({ id: String(id), zh: String(zh), en: String(en), unit: String(unit) }));
const speedMetrics = metrics.filter((metric) => metric.unit === "ms");

function latencyIndex(report: Report, baseline: Report) {
  const ratios = speedMetrics.map(({ id }) => (baseline.results[id]?.value ?? NaN) / (report.results[id]?.value ?? NaN));
  if (ratios.some((ratio) => !Number.isFinite(ratio) || ratio <= 0)) return null;
  return 100 * Math.exp(ratios.reduce((total, ratio) => total + Math.log(ratio), 0) / ratios.length);
}

function comparable(left: Report, right: Report) {
  const hasConditions = Boolean(left.comparison_id && left.dataset_sha256 && left.environment && Object.keys(left.environment).length
    && left.profile && left.chromium && left.runs > 0 && left.workflow_dataset);
  return hasConditions && left.workflow_dataset === right.workflow_dataset && left.rubric === right.rubric && left.profile === right.profile && left.chromium === right.chromium && left.runs === right.runs
    && left.comparison_id === right.comparison_id
    && left.dataset_sha256 === right.dataset_sha256 && JSON.stringify(left.environment) === JSON.stringify(right.environment);
}

function resultText(observation: Observation | undefined, unit: string, zh: boolean) {
  if (!observation) return "—";
  if (observation.successes !== undefined) return observation.successes + " / " + observation.count;
  if (unit === "check") return observation.value ? (zh ? "通过" : "Pass") : (zh ? "失败" : "Fail");
  return Math.round(observation.value * (observation.count ?? 0)) + " / " + observation.count;
}

function SpeedPair({ title, previous, current, scale, zh }: {
  title: string; previous?: Observation; current?: Observation; scale: number; zh: boolean;
}) {
  const delta = previous?.value && current ? 100 * (current.value / previous.value - 1) : undefined;
  return <article className="quality-pair">
    <div className="quality-pair-heading"><h3>{title}</h3>
      {delta !== undefined && <span className={"quality-change " + (delta < 0 ? "better" : delta > 0 ? "worse" : "")}>
        {delta < 0 ? <ArrowDown size={12} /> : delta > 0 ? <ArrowUp size={12} /> : <Minus size={12} />}
        {delta > 0 ? "+" : ""}{delta.toFixed(1)}%
      </span>}
    </div>
    <div className="quality-bars">
      {[{ key: "previous", value: previous }, { key: "current", value: current }].map(({ key, value }) =>
        <div className={"quality-bar-row " + key} key={key}>
          <span>{key === "current" ? (zh ? "本版" : "Current") : (zh ? "前版" : "Previous")}</span>
          <div className="quality-track" aria-hidden="true">{value && <i style={{ width: value.value / scale * 100 + "%" }} />}</div>
          <strong>{value ? value.value + " ms" : "—"}</strong>
        </div>)}
    </div>
    {(previous?.samples || current?.samples) && <details>
      <summary>{zh ? "查看原始样本" : "View raw samples"}</summary>
      {current?.round_p75 && <p>{zh ? "各轮 P75（展示其中位数）" : "Per-round P75s (chart shows their median)"} · {current.round_p75.join(" · ")} ms</p>}
      {previous?.samples && <p>{zh ? "前版" : "Previous"} · {previous.samples.join(" · ")} ms</p>}
      {current?.samples && <p>{zh ? "本版" : "Current"} · {current.samples.join(" · ")} ms</p>}
    </details>}
  </article>;
}

export function QualityDashboard() {
  const { locale } = useLanguage();
  const zh = locale === "zh-CN";
  const search = useSearchParams();
  const router = useRouter();
  const position = releases.findIndex((entry) => entry.id === search.get("release"));
  const releaseIndex = Math.max(0, position);
  const release = releases[releaseIndex];
  const report = reports.find((entry) => entry.release === release.id);
  const earlier = releases.slice(releaseIndex + 1).flatMap((entry) => {
    const candidate = reports.find((item) => item.release === entry.id);
    return candidate && report && comparable(report, candidate) ? [candidate] : [];
  });
  const previous = earlier[0];
  const previousRelease = releases.find((entry) => entry.id === previous?.release);
  const baseline = earlier.at(-1);
  const hasLoadFailure = report && speedMetrics.some(({ id }) => report.results[id]?.failed?.length);
  const index = report && baseline && previous && !hasLoadFailure ? latencyIndex(report, baseline) : null;
  const scale = Math.max(100, ...speedMetrics.flatMap(({ id }) => [previous?.results[id]?.value ?? 0, report?.results[id]?.value ?? 0]));
  const actionMetrics = metrics.filter(({ unit }) => unit === "action");
  const automationTime = report?.results["auto-time"];
  const previousAutomationTime = previous?.results["auto-time"];
  const actionScale = Math.max(100, ...actionMetrics.flatMap(({ id }) =>
    [previous?.results[id]?.value ?? 0, report?.results[id]?.value ?? 0]));
  const hasFailure = report && Object.values(report.results).some((item) =>
    item && (item.detail || item.failed?.length || item.value === 0));
  return <main className="architecture-page quality-page">
    <div className="architecture-content">
      <header className="quality-heading">
        <Link className="text-button" href="/architecture"><ArrowLeft size={16} />{zh ? "网站架构" : "Site architecture"}</Link>
        <h1>{zh ? "质量实测" : "Quality measurements"}</h1>
        <Link className="text-button" href="/architecture/standards">{zh ? "全部标准、封存项与透明流程" : "All standards, archives and transparent process"}</Link>
      </header>
      <div className="quality-summary">
        <div className="quality-index"><span>{zh ? "加载速度指数" : "Load speed index"}</span>
          <strong>{index?.toFixed(1) ?? "—"}</strong>
          <small>{zh ? "基准版本为 100 · 越高越快" : "Baseline 100 · Higher is faster"}</small>
        </div>
        <div className="quality-releases">
          <div className="quality-release-picker"><span>{zh ? "本版" : "Current release"}</span>
            <BoundedSelect label={zh ? "本版" : "Current release"} value={release.id}
              placeholder={zh ? "搜索日期或版本名称" : "Search date or release"}
              options={releases.map((entry) => ({ value: entry.id, label: entry.date + " · " + entry.title[zh ? "zh-CN" : "en"] }))}
              onChange={(value) => router.replace("/architecture/quality?release=" + encodeURIComponent(value), { scroll: false })} />
          </div>
          <p><span>{zh ? "前版" : "Previous"}</span> {previousRelease ? previousRelease.date + " · " + previousRelease.title[zh ? "zh-CN" : "en"] :
            (zh ? "暂无同口径的前版实测" : "No comparable previous measurement")}</p>
        </div>
      </div>
      {report ? <p className="quality-profile">{report.profile} · Chromium {report.chromium} · {zh ? "测量协议" : "Measurement protocol"} v{report.rubric}</p> :
        <p className="quality-profile" role="status">{zh ? "这个版本还没有记录实测。" : "No measurement has been recorded for this release yet."}</p>}
      {hasFailure && <p className="quality-alert">{zh ? "发现失败项。可在下方展开记录查看。" : "Some checks failed. Expand the entries below for details."}</p>}
      <p className="quality-profile">{zh ? `${archived.size} 项固定样本满分检查已封存，不再作为本次优化分。` : `${archived.size} saturated fixed-sample checks are archived and excluded from active optimization.`} <Link href="/architecture/standards#documents">{zh ? "查看原文与证据" : "View original standards and evidence"}</Link></p>
      <section className="quality-section">
        <header><h2>{zh ? "打开速度" : "Load speed"}</h2><span>{zh ? "浏览器冷缓存 P75 · 越短越快" : "Cold browser cache P75 · Shorter is faster"}</span></header>
        <div className="quality-grid">{speedMetrics.map((metric) =>
          <SpeedPair key={metric.id} title={metric[zh ? "zh" : "en"]} previous={previous?.results[metric.id]}
            current={report?.results[metric.id]} scale={scale} zh={zh} />)}</div>
      </section>
      <section className="quality-section">
        <header><h2>{zh ? "点击后多久可用" : "Interaction latency"}</h2>
          <span>{zh ? "手机视口 · 5 次 · 成功样本 P75" : "Mobile viewport · 5 trials · P75 of successes"}</span></header>
        <div className="quality-grid">{actionMetrics.map((metric) =>
          <SpeedPair key={metric.id} title={metric[zh ? "zh" : "en"]} previous={previous?.results[metric.id]}
            current={report?.results[metric.id]} scale={actionScale} zh={zh} />)}</div>
      </section>
      {automationTime && <section className="quality-section">
        <header><h2>{zh ? "导入流程耗时" : "Import workflow latency"}</h2><span>{zh ? "固定回放耗时；成功率检查已封存" : "Replay latency; saturated pass-rate checks are archived"}</span></header>
        <SpeedPair title={zh ? "完整导入回放" : "Complete import replay"} zh={zh} previous={previousAutomationTime} current={automationTime}
          scale={Math.max(100, previousAutomationTime?.value ?? 0, automationTime.value)} />
      </section>}
      <div className="quality-grid quality-checks-grid">
        {["check", "ratio", "automation"].filter((unit) => metrics.some((metric) => metric.unit === unit)).map((unit) => <section className="quality-section" key={unit}>
          <header><h2>{unit === "check" ? (zh ? "关键操作" : "Key workflows") : unit === "automation" ?
            (zh ? "自动化回放" : "Automation replay") : (zh ? "题包检查" : "Problem checks")}</h2>
            {unit === "automation" && <span>{zh ? "固定测试题包 · 无需调用模型" : "Fixed problem pack · No model call"}</span>}</header>
          <table className="quality-checks">
            <thead><tr><th scope="col">{zh ? "检查项" : "Check"}</th><th scope="col">{zh ? "前版" : "Previous"}</th><th scope="col">{zh ? "本版" : "Current"}</th></tr></thead>
            <tbody>{metrics.filter((metric) => metric.unit === unit).map((metric) => {
              const old = previous?.results[metric.id];
              const current = report?.results[metric.id];
              return <tr key={metric.id}>
                <th scope="row">{metric[zh ? "zh" : "en"]}
                  {(current?.detail || current?.failed?.length || old?.detail || old?.failed?.length) ? <details>
                    <summary>{zh ? "失败记录" : "Failures"}</summary>
                    {[old, current].map((result, version) => result && <div key={version}>
                      {result.detail && <p>{result.detail}</p>}
                      {!!result.failed?.length && <ul>{result.failed.map((key) => <li key={key}>{key}</li>)}</ul>}
                    </div>)}
                  </details> : null}</th>
                <td>{resultText(old, unit, zh)}</td><td>{resultText(current, unit, zh)}</td>
              </tr>;
            })}</tbody>
          </table>
          {unit === "automation" && <SpeedPair title={zh ? "流程耗时" : "Workflow latency"} zh={zh}
            previous={previousAutomationTime} current={automationTime}
            scale={Math.max(100, previousAutomationTime?.value ?? 0, automationTime?.value ?? 0)} />}
        </section>)}
      </div>
      <details className="quality-method">
        <summary>{zh ? "测量与计算方法" : "Measurement and calculation"}</summary>
        <p>{zh ? "速度指数只衡量加载速度，不是网站质量总分。协议 v1 的课程题量随版本变化，且未统一服务端预热，其历史变化不能全部归因于代码。协议 v2 固定题库与目标题，记录机器信息，每条路由先预热，超时单独记失败；跨协议不比较。因果判断还需要同机交替复测。" :
          "The index measures loading speed, not overall product quality. Protocol v1 varied course size and server warmup. Protocol v2 fixes the dataset and target problem, records hardware, warms routes, and reports timeouts separately. Protocols are not mixed; causal claims require interleaved measurements."}</p>
        <p>{zh ? "四项耗时使用同一零点。每轮取九次浏览器冷加载的 P75，服务端路由先预热；本次按前—后—后—前—前—后交替，各版本展示三轮 P75 的中位数，并保留 27 个样本。手机模拟四倍 CPU 降速、100 ms 延迟和 200 KB/s 带宽。" :
          "All four charts share a zero origin. Each round uses nine cold-browser loads after server-route warmup. This comparison interleaves A-B-B-A-A-B and shows the median of three P75s per version, retaining 27 samples. Mobile simulates 4× CPU slowdown, 100 ms latency, and 200 KB/s throughput."}</p>
        <p>{zh ? "速度指数是四项基准耗时与本版耗时之比的几何平均，再乘 100。题包检查覆盖每版的课程题，题量随版本变动。" :
          "The index is 100 times the geometric mean of baseline-to-current latency ratios. Checks cover each release’s full course pack, whose size can change."}</p>
        <p>{zh ? "操作从点击或输入开始计时，直到页面显示预期结果。自动化回放连续跑五次预览、导入、重复请求和非法题包校验。历史版本缺少对应测量时显示横线。" :
          "Interaction timing starts at click or input and ends when the expected result is displayed or saved. Five replays validate preview, import, retry, and rejection. Missing historical measurements are shown as dashes."}</p>
      </details>
    </div>
  </main>;
}

