"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Compass,
  Flame,
  Layers,
  MapPin,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Target,
  Wand2,
} from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import {
  regionById,
  regions,
  type Region,
  type SavedLearningPath,
} from "@/lib/problem-universe";
import { ErrorNotice } from "./ui";

type Connection = { provider: string; models: string[] };
type RegionProfile = {
  region: string;
  total: number;
  status: "supported" | "needs_check" | "limited" | "unknown";
  tests: number;
  recall: number;
  guided: number;
  again: number;
  attempted: number;
  manual: number;
  stale: number;
  evidence_ids: string[];
};
type EvidenceRecord = {
  id: string;
  title: string;
  title_en: string;
  region: string;
  difficulty: string;
  age_days: number | null;
};
type Profile = {
  evidence_hash: string;
  regions: RegionProfile[];
  records: EvidenceRecord[];
  coverage: { total: number; unmapped: number; included_records: number; stale_days: number };
};
type Claim = { region: string; reason: string; evidence_ids: string[] };
type Direction = {
  id: string;
  title_zh: string;
  title_en: string;
  mode: "deepen" | "explore";
  anchor_regions: string[];
  reason: string;
  goal_alignment: string;
  prerequisites: string[];
  probe: string;
  pass_condition: string;
};
type Report = {
  created_at: string;
  locale: string;
  vibe?: string;
  goals: string;
  strategy: string;
  focus_regions: string[];
  evidence_hash: string;
  profile: Profile;
  advice: {
    summary: string;
    strengths: Claim[];
    gaps: Claim[];
    uncertainties: string[];
    directions: Direction[];
  };
};
type Attempt = {
  at: string;
  state: string;
  model: string;
  thinking: string;
  max_output_tokens: number;
  attempts: { attempt: number; state: string; issues: string[] }[];
  token_usage?: { total_tokens?: number; reasoning_tokens?: number; status: string }[];
};
type Saved = { profile: Profile; report: Report | null; is_outdated: boolean; last_attempt?: Attempt | null };

type VibePreset = {
  id: string;
  icon: typeof Sparkles;
  strategy: "balanced" | "deepen" | "explore";
  focus: string[];
  titleZh: string;
  titleEn: string;
  taglineZh: string;
  taglineEn: string;
  promptZh: string;
  promptEn: string;
};

type MoodTag = {
  id: string;
  zh: string;
  en: string;
};

const VIBE_PRESETS: VibePreset[] = [
  {
    id: "follow-momentum",
    icon: Sparkles,
    strategy: "balanced",
    focus: [],
    titleZh: "顺着手感探索",
    titleEn: "Follow my spark",
    taglineZh: "还没想好学什么，按我最近的节奏挑一条顺手的 3 步路线",
    taglineEn: "Not sure yet—read my recent momentum and shape a natural 3-step path",
    promptZh: "我暂时没有固定目标，希望顺着已有练习的手感，先稳住最接近的一步，再自然过渡到一个有启发的新方向。",
    promptEn: "I do not have a fixed goal yet—follow my recent practice momentum, anchor one nearby win, then guide me naturally into an inspiring next frontier.",
  },
  {
    id: "ship-ai",
    icon: Flame,
    strategy: "balanced",
    focus: ["tensors", "models", "inference", "agents"],
    titleZh: "从零做出 AI 工程",
    titleEn: "Ship real AI systems",
    taglineZh: "从张量、Transformer、KV Cache 到可控 Agent 实战",
    taglineEn: "Go hands-on from tensors and Transformers to KV cache and reliable agents",
    promptZh: "我想把深度学习与大模型工程串起来，从底层算子和模型结构走到高效推理与可控 Agent。",
    promptEn: "Connect deep learning fundamentals with real LLM engineering—from tensor ops and models to inference and reliable agents.",
  },
  {
    id: "sharpen-intuition",
    icon: Layers,
    strategy: "balanced",
    focus: ["structures", "graph", "dp", "tree-dp"],
    titleZh: "打磨算法直觉",
    titleEn: "Sharpen algorithmic intuition",
    taglineZh: "在数据结构、图搜索、动态规划与树形结构里练出清晰思路",
    taglineEn: "Build crisp mental models across data structures, graphs, DP, and trees",
    promptZh: "我想打磨核心算法直觉，把数据结构、图搜索与动态规划的思考方式串成清晰路径。",
    promptEn: "Sharpen my algorithmic intuition across data structures, graph search, dynamic programming, and tree recurrences.",
  },
  {
    id: "harden-systems",
    icon: ShieldCheck,
    strategy: "balanced",
    focus: ["systems", "concurrency", "event-replay", "agent-recovery"],
    titleZh: "把系统做稳",
    titleEn: "Harden engineering craft",
    taglineZh: "数据库、幂等并发、故障恢复与重放——打磨生产可靠性",
    taglineEn: "Databases, concurrency, recovery, and replay for production-grade reliability",
    promptZh: "我想提升系统工程与可靠性能力，重点覆盖数据存储、并发幂等、失败恢复与可控自动化。",
    promptEn: "Level up production systems reliability across storage, concurrency, idempotency, failure recovery, and event replay.",
  },
  {
    id: "fix-blind-spots",
    icon: Target,
    strategy: "deepen",
    focus: [],
    titleZh: "补齐卡点与盲区",
    titleEn: "Close my blind spots",
    taglineZh: "把之前靠提示或半熟的内容踩实，变成真正的独立手感",
    taglineEn: "Turn shaky or guided topics into confident, independent mastery",
    promptZh: "优先针对我已有尝试但还不稳的区域做深挖与变式检验，把半懂不懂的地方彻底夯实。",
    promptEn: "Prioritize deepening areas where I have partial or guided attempts so shaky concepts become solid independent skills.",
  },
  {
    id: "uncharted-leap",
    icon: Compass,
    strategy: "explore",
    focus: [],
    titleZh: "闯进全新领地",
    titleEn: "Drift somewhere new",
    taglineZh: "跳出舒适区，从已知主题搭桥进入没碰过的新前沿",
    taglineEn: "Step outside my comfort zone and bridge into uncharted territory",
    promptZh: "我想跳出舒适区，从已有知识出发搭桥进入全新主题，打开新的能力边界。",
    promptEn: "Step outside my comfort zone and bridge from what I know into uncharted frontier topics.",
  },
];

const MOOD_TAGS: MoodTag[] = [
  { id: "quick", zh: "30 分钟轻体验", en: "30-min light session" },
  { id: "hands-on", zh: "偏动手写代码", en: "Hands-on coding" },
  { id: "principles", zh: "想吃透底层原理", en: "Deep first principles" },
  { id: "practical", zh: "贴近项目 / 面试", en: "Project & interview ready" },
];

const MAX_FOCUS_REGIONS = 6;

function orderPathDirections(directions: Direction[]): Direction[] {
  const deepenSteps = directions.filter((direction) => direction.mode === "deepen");
  const exploreSteps = directions.filter((direction) => direction.mode === "explore");
  return [...deepenSteps, ...exploreSteps];
}

function buildCombinedGoals(
  preset: VibePreset,
  selectedMoods: string[],
  customNote: string,
  zh: boolean,
): string {
  const parts: string[] = [zh ? preset.promptZh : preset.promptEn];
  if (selectedMoods.length > 0) {
    const moodLabels = MOOD_TAGS.filter((tag) => selectedMoods.includes(tag.id)).map((tag) =>
      zh ? tag.zh : tag.en,
    );
    parts.push((zh ? "偏好节奏：" : "Session vibe: ") + moodLabels.join(" / "));
  }
  const trimmedNote = customNote.trim();
  if (trimmedNote) {
    parts.push((zh ? "补充想法：" : "Personal note: ") + trimmedNote);
  }
  return parts.join("\n").slice(0, 1200);
}

export function UniverseCoach({
  activePath,
  activeNodes,
  onExplore,
  onFrontier,
  onPathChange,
  onPathGenerated,
  onDraftTopic,
}: {
  activePath?: SavedLearningPath | null;
  activeNodes?: Region[];
  onExplore: (id: string) => void;
  onFrontier: () => void;
  onPathChange?: (regionIds: string[]) => void;
  onPathGenerated?: (path: SavedLearningPath, savedPaths: SavedLearningPath[]) => void;
  onDraftTopic?: (topicName: string) => void;
}) {
  const { locale } = useLanguage();
  const zh = locale === "zh-CN";
  const [isOpen, setIsOpen] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [connections, setConnections] = useState<Connection[] | null>(null);
  const [selection, setSelection] = useState("");
  const [saved, setSaved] = useState<Saved | null>(null);
  const [selectedVibeId, setSelectedVibeId] = useState<string>("follow-momentum");
  const [selectedMoods, setSelectedMoods] = useState<string[]>([]);
  const [customNote, setCustomNote] = useState("");
  const [maxSteps, setMaxSteps] = useState(4);
  const [strategy, setStrategy] = useState<"balanced" | "deepen" | "explore">("balanced");
  const [focus, setFocus] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busyMode, setBusyMode] = useState<"path" | "assessment" | null>(null);
  const busy = busyMode !== null;

  const activePreset = useMemo(
    () => VIBE_PRESETS.find((preset) => preset.id === selectedVibeId) ?? VIBE_PRESETS[0],
    [selectedVibeId],
  );

  const nodeLabelMap = useMemo(() => {
    const map = new Map<string, { zh: string; en: string }>();
    for (const region of regions) {
      map.set(region.id, { zh: region.zh, en: region.en });
    }
    for (const node of activeNodes ?? []) {
      map.set(node.id, { zh: node.zh, en: node.en });
    }
    return map;
  }, [activeNodes]);

  useEffect(() => {
    if (!isOpen) return;
    const controller = new AbortController();
    void Promise.all([
      api<Connection[]>("/problem-agent/connections", { signal: controller.signal }),
      api<Saved>("/problem-agent/universe/assessment", { signal: controller.signal }),
    ])
      .then(([loadedConnections, state]) => {
        if (controller.signal.aborted) return;
        setConnections(loadedConnections);
        const first = loadedConnections.find((connection) => connection.models.length);
        const preferredModel = first?.models.find((model) => model === "deepseek-flash") ?? first?.models[0];
        setSelection(first ? JSON.stringify([first.provider, preferredModel]) : "");
        setSaved(state);
        if (state.report) {
          if (state.report.vibe && VIBE_PRESETS.some((preset) => preset.id === state.report?.vibe)) {
            setSelectedVibeId(state.report.vibe);
          }
          if (state.report.strategy === "balanced" || state.report.strategy === "deepen" || state.report.strategy === "explore") {
            setStrategy(state.report.strategy);
          }
          setFocus(state.report.focus_regions ?? []);
          onPathChange?.(state.report.advice.directions.map((direction) => direction.id));
        }
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(errorMessage(failure));
      });
    return () => controller.abort();
  }, [isOpen, onPathChange]);

  function selectVibe(preset: VibePreset) {
    setSelectedVibeId(preset.id);
    setStrategy(preset.strategy);
    setFocus(preset.focus);
  }

  function toggleMood(moodId: string) {
    setSelectedMoods((current) =>
      current.includes(moodId) ? current.filter((item) => item !== moodId) : [...current, moodId],
    );
  }

  async function generateQuickPath() {
    if (!selection) return;
    const [provider, model] = JSON.parse(selection) as string[];
    const goalsPayload = buildCombinedGoals(activePreset, selectedMoods, customNote, zh);
    setBusyMode("path");
    setError("");
    try {
      const result = await api<{ path: SavedLearningPath; saved_paths: SavedLearningPath[] }>(
        "/problem-agent/universe/generate-path",
        {
          method: "POST",
          body: JSON.stringify({
            provider,
            model,
            locale,
            vibe: selectedVibeId,
            goal: goalsPayload.slice(0, 600),
            max_steps: maxSteps,
            save: true,
          }),
        },
      );
      onPathGenerated?.(result.path, result.saved_paths);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusyMode(null);
    }
  }

  async function requestAdvice() {
    if (!selection) return;
    const [provider, model] = JSON.parse(selection) as string[];
    const goalsPayload = buildCombinedGoals(activePreset, selectedMoods, customNote, zh);
    setBusyMode("assessment");
    setError("");
    try {
      const report = await api<Report>("/problem-agent/universe/coach?update_graph=true", {
        method: "POST",
        body: JSON.stringify({
          provider,
          model,
          locale,
          vibe: selectedVibeId,
          goals: goalsPayload,
          strategy,
          focus_regions: focus,
        }),
      });
      setSaved({ report, profile: report.profile, is_outdated: false });
      onPathChange?.(report.advice.directions.map((direction) => direction.id));
      onFrontier();
    } catch (failure) {
      setError(errorMessage(failure));
      void api<Saved>("/problem-agent/universe/assessment").then(setSaved).catch(() => undefined);
    } finally {
      setBusyMode(null);
    }
  }

  function regionLabel(id: string): string {
    return nodeLabelMap.get(id)?.[zh ? "zh" : "en"] ?? regionById.get(id)?.[zh ? "zh" : "en"] ?? id;
  }

  function renderEvidenceLinks(claim: Claim) {
    return (
      <div className="universe-evidence-links">
        {claim.evidence_ids.map((id) => {
          const record = saved?.report?.profile.records.find((item) => item.id === id);
          return (
            <Link
              href={"/problems/" + encodeURIComponent(id) + "?returnTo=" + encodeURIComponent("/universe")}
              key={id}
            >
              {zh ? record?.title ?? id : record?.title_en || record?.title || id}
            </Link>
          );
        })}
      </div>
    );
  }

  const report = saved?.report;
  const advice = report?.advice;
  const orderedDirections = useMemo(
    () => (advice ? orderPathDirections(advice.directions) : []),
    [advice],
  );
  const profileSummary = useMemo(() => {
    const regionList = saved?.profile.regions ?? [];
    return {
      supported: regionList.filter((item) => item.status === "supported").length,
      needsCheck: regionList.filter((item) => item.status === "needs_check").length,
      uncharted: regionList.filter((item) => item.status === "unknown").length,
    };
  }, [saved]);

  return (
    <section className="universe-coach" aria-label={zh ? "AI 学习路线向导" : "AI Learning Path Guide"}>
      <div className="coach-banner">
        <div className="coach-banner-copy">
          <div className="coach-banner-eyebrow">
            <Sparkles size={14} aria-hidden="true" />
            <span>{zh ? "直觉式学习路线" : "Vibe-first learning path"}</span>
          </div>
          <h2>{zh ? "不确定下一步学什么？让 AI 顺着手感排出路线" : "Not sure what to learn next? Pick a vibe"}</h2>
          <p>
            {zh
              ? "不用先写长篇计划：选一种此刻想走的感觉，AI 会结合你的真实做题记录，排出从稳固到拓展的 3 步路线并同步到上方星图。"
              : "No blank forms required—choose a learning vibe and AI will read your real practice signals to craft a connected 3-step path right on the atlas."}
          </p>
        </div>
        <button
          className={"button universe-coach-toggle" + (isOpen ? "" : " button-primary")}
          type="button"
          aria-expanded={isOpen}
          onClick={() => setIsOpen((open) => !open)}
        >
          <Wand2 size={15} />
          {isOpen
            ? zh
              ? "收起向导"
              : "Hide guide"
            : zh
              ? "用 AI 探索学习路线"
              : "Explore my learning frontier with AI"}
          {isOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
        </button>
      </div>

      {isOpen && (
        <div className="universe-coach-panel">
          <div className="coach-step-block">
            <div className="coach-step-label">
              <span>01</span>
              <h3>{zh ? "选一种此刻想学的感觉（不知道选什么就用第一张）" : "Pick your current vibe (or keep the default)"}</h3>
            </div>
            <div className="coach-vibe-grid" role="radiogroup" aria-label={zh ? "学习方向感觉" : "Learning vibe"}>
              {VIBE_PRESETS.map((preset) => {
                const Icon = preset.icon;
                const isSelected = preset.id === selectedVibeId;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    disabled={busy}
                    className={"coach-vibe-card" + (isSelected ? " is-selected" : "")}
                    onClick={() => selectVibe(preset)}
                  >
                    <div className="coach-vibe-card-head">
                      <Icon size={16} aria-hidden="true" />
                      <strong>{zh ? preset.titleZh : preset.titleEn}</strong>
                    </div>
                    <p>{zh ? preset.taglineZh : preset.taglineEn}</p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="coach-step-block coach-mood-block">
            <div className="coach-mood-chips" role="group" aria-label={zh ? "节奏偏好" : "Session mood"}>
              {MOOD_TAGS.map((tag) => {
                const isActive = selectedMoods.includes(tag.id);
                return (
                  <button
                    key={tag.id}
                    type="button"
                    disabled={busy}
                    className={"coach-mood-chip" + (isActive ? " is-active" : "")}
                    aria-pressed={isActive}
                    onClick={() => toggleMood(tag.id)}
                  >
                    {zh ? tag.zh : tag.en}
                  </button>
                );
              })}
            </div>
            <input
              type="text"
              className="field coach-note-input"
              maxLength={400}
              disabled={busy}
              value={customNote}
              onChange={(event) => setCustomNote(event.target.value)}
              aria-label={zh ? "补充一句此刻的想法（可选）" : "Optional personal note"}
              placeholder={
                zh
                  ? "想补充一句话吗？（完全可选，例如：最近对注意力机制很感兴趣 / 想准备系统面试……）"
                  : "Optional note—e.g. curious about attention mechanics, or prepping for systems interviews…"
              }
            />
          </div>

          <div className="universe-coach-controls">
            <button
              className="button button-primary coach-generate-btn"
              type="button"
              onClick={() => void generateQuickPath()}
              disabled={!selection || busy}
            >
              <Sparkles size={15} />
              {busyMode === "path"
                ? zh
                  ? "正在按当前图谱生成路线…"
                  : "Generating path…"
                : zh
                  ? "生成并保存学习路线"
                  : "Generate & save path"}
            </button>
            <button
              className="button"
              type="button"
              onClick={() => void requestAdvice()}
              disabled={!selection || busy}
            >
              {busyMode === "assessment"
                ? zh
                  ? "正在分析做题证据…"
                  : "Analyzing evidence…"
                : zh
                  ? "完整做题证据诊断"
                  : "Full evidence check"}
            </button>
            <select
              className="field coach-steps-select"
              aria-label={zh ? "路线步数上限" : "Path length"}
              value={maxSteps}
              disabled={busy}
              onChange={(event) => setMaxSteps(Number(event.target.value))}
            >
              {[3, 4, 5, 6].map((count) => (
                <option key={count} value={count}>
                  {zh ? `${count} 步路线` : `${count} steps`}
                </option>
              ))}
            </select>
            {!!selection && (
              <select
                className="field coach-model-select"
                aria-label={zh ? "评估模型" : "Assessment model"}
                value={selection}
                disabled={busy}
                onChange={(event) => setSelection(event.target.value)}
              >
                {connections?.flatMap(({ provider, models }) =>
                  models.map((model) => (
                    <option value={JSON.stringify([provider, model])} key={JSON.stringify([provider, model])}>
                      {provider} · {model}
                    </option>
                  )),
                )}
              </select>
            )}
            <button
              type="button"
              className="text-button coach-advanced-toggle"
              aria-expanded={showAdvanced}
              onClick={() => setShowAdvanced((open) => !open)}
            >
              <SlidersHorizontal size={14} />
              {zh ? "微调范围与证据详情" : "Fine-tune & evidence"}
            </button>
          </div>

          {!connections && !error && (
            <p className="coach-status-note" role="status">
              {zh ? "正在读取你的做题轨迹与上次路线…" : "Loading your practice signals and last path…"}
            </p>
          )}
          {connections && !selection && (
            <p className="coach-status-note">
              {zh ? "请先在题库的出题助手中连接一个模型。" : "Connect a model in the problem assistant first."}
            </p>
          )}
          <ErrorNotice message={error} />

          {showAdvanced && (
            <div className="coach-advanced-drawer">
              <div className="coach-advanced-row">
                <label>
                  <span>{zh ? "探索比例" : "Depth vs breadth"}</span>
                  <select
                    className="field"
                    value={strategy}
                    disabled={busy}
                    onChange={(event) =>
                      setStrategy(event.target.value as "balanced" | "deepen" | "explore")
                    }
                  >
                    <option value="balanced">{zh ? "兼顾深挖与拓展" : "Balance depth and breadth"}</option>
                    <option value="deepen">{zh ? "优先深挖已有主题" : "Prioritize deepening"}</option>
                    <option value="explore">{zh ? "优先拓展全新主题" : "Prioritize new territory"}</option>
                  </select>
                </label>
                <div className="coach-advanced-links">
                  <Link href="/architecture/standards?domain=ability">
                    {zh ? "查看评估标准与边界" : "Evidence standard & process"}
                  </Link>
                </div>
              </div>

              <fieldset className="universe-focus-regions" disabled={busy}>
                <legend>
                  {zh
                    ? `指定关注主题（最多 ${MAX_FOCUS_REGIONS} 项，不选则由 AI 自由判断）`
                    : `Optional focus topics (up to ${MAX_FOCUS_REGIONS})`}
                </legend>
                {regions
                  .filter((region) => region.id !== "unmapped")
                  .map((region) => (
                    <label key={region.id} className={focus.includes(region.id) ? "is-checked" : ""}>
                      <input
                        type="checkbox"
                        checked={focus.includes(region.id)}
                        disabled={!focus.includes(region.id) && focus.length >= MAX_FOCUS_REGIONS}
                        onChange={(event) =>
                          setFocus(
                            event.target.checked
                              ? [...focus, region.id]
                              : focus.filter((id) => id !== region.id),
                          )
                        }
                      />
                      {region[zh ? "zh" : "en"]}
                    </label>
                  ))}
              </fieldset>

              <p className="universe-assessment-limit">
                {zh
                  ? "未做题 ≠ 薄弱，测试通过 ≠ 全面掌握；仅发送题目标题、难度、状态与回顾日期，不发送代码、题解或私人笔记。Flash 开启 high 思考，最多一次定向修复，失败时保留原路线。"
                  : "Unseen topics are unknown, not weak; test passes are not general mastery. Only problem titles, difficulty, status, and review dates are sent—never code, solutions, or private notes."}
              </p>

              {saved?.last_attempt && (
                <details className="universe-profile">
                  <summary>{zh ? "最近一次生成的透明记录" : "Latest generation trace"}</summary>
                  <p>
                    {saved.last_attempt.model} · {saved.last_attempt.thinking} ·{" "}
                    {saved.last_attempt.max_output_tokens} token ·{" "}
                    {new Date(saved.last_attempt.at).toLocaleString(locale)}
                  </p>
                  {saved.last_attempt.attempts.map((attempt) => (
                    <p key={attempt.attempt}>
                      {attempt.attempt} · {attempt.state} {attempt.issues.join("; ")}
                    </p>
                  ))}
                  {saved.last_attempt.token_usage?.map((usage, index) => (
                    <p key={index}>
                      {index + 1} · {zh ? "总 token / 其中推理：" : "Total / reasoning tokens: "}
                      {usage.total_tokens ?? (zh ? "未知" : "unknown")} /{" "}
                      {usage.reasoning_tokens ?? (zh ? "未知" : "unknown")}
                    </p>
                  ))}
                </details>
              )}

              {saved && (
                <details className="universe-profile">
                  <summary>{zh ? "当前证据统计表" : "Current evidence breakdown"}</summary>
                  <p>
                    {zh
                      ? `共 ${saved.profile.coverage.total} 道题（${saved.profile.coverage.unmapped} 道待归类）；最多发送 ${saved.profile.coverage.included_records} 条代表记录。超过 ${saved.profile.coverage.stale_days} 天的记录建议复核。`
                      : `${saved.profile.coverage.total} problems (${saved.profile.coverage.unmapped} unmapped); up to ${saved.profile.coverage.included_records} representative records sent.`}
                  </p>
                  <div className="universe-profile-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>{zh ? "主题" : "Topic"}</th>
                          <th>{zh ? "题量" : "Items"}</th>
                          <th>{zh ? "测试" : "Tests"}</th>
                          <th>{zh ? "回想" : "Recall"}</th>
                          <th>{zh ? "待核验" : "Check"}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {saved.profile.regions
                          .filter((region) => region.total > 0)
                          .map((region) => (
                            <tr key={region.region}>
                              <th>{regionLabel(region.region)}</th>
                              <td>{region.total}</td>
                              <td>{region.tests}</td>
                              <td>{region.recall}</td>
                              <td>{region.again + region.guided + region.attempted}</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}
            </div>
          )}

          {activePath && (
            <div className="universe-advice coach-saved-path-view" aria-live="polite">
              <div className="coach-path-hero">
                <div className="coach-path-hero-head">
                  <div>
                    <span className="coach-hero-tag">{zh ? "已保存的灵感路线" : "Saved learning path"}</span>
                    <h3>{zh ? activePath.title_zh : activePath.title_en}</h3>
                  </div>
                  {activePath.created_at && (
                    <div className="coach-hero-meta">
                      <time dateTime={activePath.created_at}>
                        {new Date(activePath.created_at).toLocaleString(locale)}
                      </time>
                    </div>
                  )}
                </div>
                <p className="coach-summary-text">{activePath.summary}</p>
              </div>
              <ol className="coach-timeline">
                {activePath.steps.map((step, index) => {
                  const title = zh ? step.title_zh : step.title_en;
                  return (
                    <li className="coach-timeline-step" key={step.node_id}>
                      <div className="coach-step-rail" aria-hidden="true">
                        <span className="coach-step-number">0{index + 1}</span>
                        {index < activePath.steps.length - 1 && <i className="coach-step-connector" />}
                      </div>
                      <article className="universe-direction">
                        <div className="coach-direction-top">
                          <span className={"coach-mode-pill " + step.mode}>
                            {step.mode === "deepen"
                              ? zh
                                ? "深挖稳固"
                                : "Deepen"
                              : zh
                                ? "向外拓展"
                                : "Explore"}
                          </span>
                          {step.anchor_node_ids.length > 0 && (
                            <div className="coach-anchor-pills">
                              {step.anchor_node_ids.map((anchorId) => (
                                <button
                                  key={anchorId}
                                  type="button"
                                  className="coach-anchor-pill"
                                  onClick={() => onExplore(anchorId)}
                                >
                                  {zh ? "衔接：" : "From: "}
                                  {regionLabel(anchorId)}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                        <h4>{title}</h4>
                        <p className="coach-direction-reason">{step.reason}</p>
                        <p className="coach-direction-fit">
                          <strong>{zh ? "为什么现在走这一步：" : "Why now: "}</strong>
                          {step.why_now}
                        </p>
                        {(step.prerequisites.length > 0 || step.probe || step.pass_condition) && (
                          <details className="coach-probe-details">
                            <summary>{zh ? "展开前置要点与过关自检" : "Prerequisites & quick self-check"}</summary>
                            {step.prerequisites.length > 0 && (
                              <p>
                                <strong>{zh ? "前置：" : "Prerequisites: "}</strong>
                                {step.prerequisites.join(" · ")}
                              </p>
                            )}
                            {step.probe && (
                              <p>
                                <strong>{zh ? "小检验：" : "Quick probe: "}</strong>
                                {step.probe}
                              </p>
                            )}
                            {step.pass_condition && (
                              <p>
                                <strong>{zh ? "过关信号：" : "Pass signal: "}</strong>
                                {step.pass_condition}
                              </p>
                            )}
                          </details>
                        )}
                        <div className="coach-direction-actions">
                          <button
                            className="button coach-locate-btn"
                            type="button"
                            onClick={() => onExplore(step.node_id)}
                          >
                            <MapPin size={14} />
                            {zh ? "在星图中定位" : "Locate on map"}
                          </button>
                          {onDraftTopic && (
                            <button
                              className="text-button"
                              type="button"
                              onClick={() => onDraftTopic(title)}
                            >
                              <Sparkles size={13} />
                              {zh ? "为这一步起草练习" : "Draft starter exercise"}
                              <ArrowRight size={13} />
                            </button>
                          )}
                        </div>
                      </article>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}

          {advice && report && (
            <div className="universe-advice" aria-live="polite">
              <div className="coach-path-hero">
                <div className="coach-path-hero-head">
                  <div>
                    <span className="coach-hero-tag">{zh ? "为你定制的学习路线" : "Your learning path"}</span>
                    <h3>{zh ? "从此刻出发的 3 步路径" : "Your next steps from here"}</h3>
                  </div>
                  <div className="coach-hero-meta">
                    <div className="coach-signal-pills">
                      <span className="signal-supported">
                        {profileSummary.supported} {zh ? "稳固线索" : "supported"}
                      </span>
                      <span className="signal-check">
                        {profileSummary.needsCheck} {zh ? "待加强" : "to check"}
                      </span>
                      <span className="signal-unknown">
                        {profileSummary.uncharted} {zh ? "未探索" : "uncharted"}
                      </span>
                    </div>
                    <time dateTime={report.created_at}>
                      {new Date(report.created_at).toLocaleString(locale)}
                    </time>
                  </div>
                </div>
                {saved?.is_outdated && (
                  <p className="coach-outdated-note" role="status">
                    {zh
                      ? "你最近有新的做题记录，可随时重新生成以刷新路线。"
                      : "Your practice records changed since this path was created—regenerate anytime to refresh."}
                  </p>
                )}
                <p className="coach-summary-text">{advice.summary}</p>
              </div>

              <ol className="coach-timeline">
                {orderedDirections.map((direction, index) => {
                  const title = zh ? direction.title_zh : direction.title_en;
                  return (
                    <li className="coach-timeline-step" key={direction.id}>
                      <div className="coach-step-rail" aria-hidden="true">
                        <span className="coach-step-number">0{index + 1}</span>
                        {index < orderedDirections.length - 1 && <i className="coach-step-connector" />}
                      </div>
                      <article className="universe-direction">
                        <div className="coach-direction-top">
                          <span className={"coach-mode-pill " + direction.mode}>
                            {direction.mode === "deepen"
                              ? zh
                                ? "深挖稳固 · 夯实手感"
                                : "Deepen · Build fluency"
                              : zh
                                ? "向外拓展 · 打开边界"
                                : "Explore · New frontier"}
                          </span>
                          <div className="coach-anchor-pills">
                            {direction.anchor_regions.map((anchorId) => (
                              <button
                                key={anchorId}
                                type="button"
                                className="coach-anchor-pill"
                                onClick={() => onExplore(anchorId)}
                              >
                                {zh ? "衔接：" : "From: "}
                                {regionLabel(anchorId)}
                              </button>
                            ))}
                          </div>
                        </div>

                        <h4>{title}</h4>
                        <p className="coach-direction-reason">{direction.reason}</p>
                        <p className="coach-direction-fit">
                          <strong>{zh ? "为什么适合此刻的你：" : "Why it fits your vibe: "}</strong>
                          {direction.goal_alignment}
                        </p>

                        <details className="coach-probe-details">
                          <summary>{zh ? "展开前置要点与过关自检" : "Prerequisites & quick self-check"}</summary>
                          <p>
                            <strong>{zh ? "前置：" : "Prerequisites: "}</strong>
                            {direction.prerequisites.join(" · ")}
                          </p>
                          <p>
                            <strong>{zh ? "小检验：" : "Quick probe: "}</strong>
                            {direction.probe}
                          </p>
                          <p>
                            <strong>{zh ? "过关信号：" : "Pass signal: "}</strong>
                            {direction.pass_condition}
                          </p>
                        </details>

                        <div className="coach-direction-actions">
                          <button
                            className="button coach-locate-btn"
                            type="button"
                            onClick={() => onExplore(direction.id)}
                          >
                            <MapPin size={14} />
                            {zh ? "在星图中定位" : "Locate on map"}
                          </button>
                          {onDraftTopic && (
                            <button
                              className="text-button"
                              type="button"
                              onClick={() => onDraftTopic(title)}
                            >
                              <Sparkles size={13} />
                              {zh ? "为这一步起草练习" : "Draft starter exercise"}
                              <ArrowRight size={13} />
                            </button>
                          )}
                        </div>
                      </article>
                    </li>
                  );
                })}
              </ol>

              {(advice.strengths.length > 0 || advice.gaps.length > 0) && (
                <div className="universe-assessment-columns">
                  {advice.strengths.length > 0 && (
                    <section>
                      <h3>{zh ? "已有手感支撑" : "Supported strengths"}</h3>
                      {advice.strengths.map((claim) => (
                        <article key={claim.region}>
                          <h4>{regionLabel(claim.region)}</h4>
                          <p>{claim.reason}</p>
                          {renderEvidenceLinks(claim)}
                        </article>
                      ))}
                    </section>
                  )}
                  {advice.gaps.length > 0 && (
                    <section>
                      <h3>{zh ? "值得优先踩实" : "Worth reinforcing"}</h3>
                      {advice.gaps.map((claim) => (
                        <article key={claim.region}>
                          <h4>{regionLabel(claim.region)}</h4>
                          <p>{claim.reason}</p>
                          {renderEvidenceLinks(claim)}
                        </article>
                      ))}
                    </section>
                  )}
                </div>
              )}

              <details className="coach-uncertainties">
                <summary>{zh ? "证据边界与尚未覆盖的区域" : "Evidence limits & unknowns"}</summary>
                <ul>
                  {advice.uncertainties.map((text) => (
                    <li key={text}>{text}</li>
                  ))}
                </ul>
              </details>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
