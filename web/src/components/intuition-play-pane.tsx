"use client";

import "@/app/intuition.css";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  Code2,
  Play,
  RotateCcw,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { tokenizeCode } from "@/lib/code-highlight";
import { useLanguage } from "@/lib/i18n";
import {
  buildFunAnalogyPrompt,
  extractIntuitionPlaybook,
  loadIntuitionMastered,
  toggleIntuitionMastered,
  type CoreLineChallenge,
} from "@/lib/intuition-mode";
import { playSfx } from "@/lib/sound-engine";
import { triggerCelebration } from "@/lib/visual-assets";
import { MarkdownContent } from "./markdown-content";

const CHOICE_LETTERS = ["A", "B", "C", "D"];
const INLINE_RICH_RE = /\$|\\\(|\\\[|`|\*\*/;

function HighlightedCode({ text }: { text: string }) {
  const tokens = useMemo(() => tokenizeCode(text), [text]);
  return (
    <>
      {tokens.map((tok, i) =>
        tok.type === "plain" ? (
          tok.text
        ) : (
          <span key={i} className={`tok-${tok.type}`}>
            {tok.text}
          </span>
        ),
      )}
    </>
  );
}

function InlineMathLabel({ text }: { text: string }) {
  if (!INLINE_RICH_RE.test(text)) {
    return <>{text}</>;
  }
  return (
    <span className="intuition-inline-md">
      <MarkdownContent>{text}</MarkdownContent>
    </span>
  );
}

function dedentChallengeLines(ch: CoreLineChallenge): {
  beforeLines: string[];
  indent: string;
  afterLines: string[];
} {
  const nonEmpty: string[] = [
    ...ch.beforeLines.filter((line) => line.trim().length > 0),
    `${ch.indent}${ch.prefix}${ch.answer}`,
    ...ch.afterLines.filter((line) => line.trim().length > 0),
  ];
  let minIndent = Infinity;
  for (const line of nonEmpty) {
    const match = line.match(/^[ \t]*/);
    const len = match ? match[0].length : 0;
    if (len < minIndent) minIndent = len;
  }
  if (!Number.isFinite(minIndent) || minIndent <= 0) {
    return { beforeLines: ch.beforeLines, indent: ch.indent, afterLines: ch.afterLines };
  }
  const strip = (line: string) => (line.length >= minIndent ? line.slice(minIndent) : line.trimStart());
  return {
    beforeLines: ch.beforeLines.map((line) => (line.trim() ? strip(line) : "")),
    indent: ch.indent.length >= minIndent ? ch.indent.slice(minIndent) : "",
    afterLines: ch.afterLines.map((line) => (line.trim() ? strip(line) : "")),
  };
}

export function IntuitionPlayPane({
  taskId,
  title,
  description,
  solution,
  onLoadFullCodeAndRun,
  onSwitchToCode,
}: {
  taskId: string;
  title: string;
  description: string;
  solution: string;
  onLoadFullCodeAndRun?: (code: string) => void;
  onSwitchToCode: () => void;
}) {
  const { t, locale } = useLanguage();
  const playbook = useMemo(
    () => extractIntuitionPlaybook(title, description, solution, locale),
    [title, description, solution, locale],
  );
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [activeIndex, setActiveIndex] = useState(0);
  const [viewMode, setViewMode] = useState<"focus" | "all">("focus");
  const [mastered, setMastered] = useState(() => loadIntuitionMastered().has(taskId));
  const [copiedAnalogy, setCopiedAnalogy] = useState(false);

  const totalChallenges = playbook.challenges.length;
  const safeActiveIndex = totalChallenges > 0 ? Math.min(activeIndex, totalChallenges - 1) : 0;

  const solvedCount = playbook.challenges.filter((ch) => {
    const idx = picked[ch.id];
    return idx !== undefined && ch.choices[idx]?.isCorrect;
  }).length;
  const allCleared = totalChallenges > 0 && solvedCount === totalChallenges;

  const stepGridCols = totalChallenges === 2 || totalChallenges === 4 ? 2 : 3;

  const pickChoice = useCallback(
    (challengeId: string, choiceIdx: number, isCorrect: boolean) => {
      playSfx(isCorrect ? "success" : "pop");
      setPicked((prev) => {
        const next = { ...prev, [challengeId]: choiceIdx };
        if (isCorrect) {
          const nextSolved = playbook.challenges.filter((ch) => {
            const i = next[ch.id];
            return i !== undefined && ch.choices[i]?.isCorrect;
          }).length;
          if (nextSolved === totalChallenges && totalChallenges > 0) {
            triggerCelebration();
            if (!mastered) {
              toggleIntuitionMastered(taskId, true);
              setMastered(true);
            }
            toast.success(t("核心直觉全通！已标记为「已看懂」"));
          }
        }
        return next;
      });
    },
    [mastered, playbook.challenges, t, taskId, totalChallenges],
  );

  // Subtle keyboard flow in Focused Step mode: 1-4 / A-D picks an option, ArrowLeft/Right steps
  useEffect(() => {
    if (viewMode !== "focus" || totalChallenges === 0) return;
    function handleKey(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      const current = playbook.challenges[safeActiveIndex];
      if (!current) return;
      if (event.key === "ArrowRight" && totalChallenges > 1) {
        event.preventDefault();
        playSfx("tab");
        setActiveIndex((prev) => (prev + 1) % totalChallenges);
        return;
      }
      if (event.key === "ArrowLeft" && totalChallenges > 1) {
        event.preventDefault();
        playSfx("tab");
        setActiveIndex((prev) => (prev - 1 + totalChallenges) % totalChallenges);
        return;
      }
      const keyUpper = event.key.toUpperCase();
      let idx = -1;
      if (event.key >= "1" && event.key <= "4") idx = Number(event.key) - 1;
      else idx = CHOICE_LETTERS.indexOf(keyUpper);
      if (idx >= 0 && idx < current.choices.length) {
        event.preventDefault();
        pickChoice(current.id, idx, current.choices[idx].isCorrect);
      }
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [pickChoice, playbook.challenges, safeActiveIndex, totalChallenges, viewMode]);

  function handleToggleMastered() {
    const next = !mastered;
    toggleIntuitionMastered(taskId, next);
    setMastered(next);
    if (next) {
      playSfx("success");
      triggerCelebration();
      toast.success(t("已标记「核心直觉已看懂」，项目库进度已同步"));
    } else {
      playSfx("tick");
      toast.message(t("已取消直觉掌握标记"));
    }
  }

  async function copyAnalogyPrompt() {
    try {
      await navigator.clipboard.writeText(
        buildFunAnalogyPrompt(title, description, locale === "en" ? "en" : "zh-CN"),
      );
      setCopiedAnalogy(true);
      playSfx("pop");
      toast.success(t("已复制「生活类比讲透」提示词，直接发给 Web AI 即可"));
      window.setTimeout(() => setCopiedAnalogy(false), 2200);
    } catch {
      toast.error(t("复制失败，请检查剪贴板权限"));
    }
  }

  function findNextUnsolvedIndex(afterIdx: number): number {
    if (totalChallenges <= 1) return -1;
    for (let offset = 1; offset < totalChallenges; offset += 1) {
      const idx = (afterIdx + offset) % totalChallenges;
      const ch = playbook.challenges[idx];
      const chosenIdx = picked[ch.id];
      if (chosenIdx === undefined || !ch.choices[chosenIdx]?.isCorrect) return idx;
    }
    return -1;
  }

  function renderCheckpointStage(ch: CoreLineChallenge, idx: number, showHeaderTitle: boolean) {
    const chosenIdx = picked[ch.id];
    const chosen = chosenIdx !== undefined ? ch.choices[chosenIdx] : null;
    const isCorrect = Boolean(chosen?.isCorrect);
    const startLine = Math.max(1, ch.lineNumber - ch.beforeLines.length);
    const targetLine = startLine + ch.beforeLines.length;
    const endLine = targetLine + ch.afterLines.length;
    const nextUnsolved = viewMode === "focus" ? findNextUnsolvedIndex(idx) : -1;
    const dedented = dedentChallengeLines(ch);
    const localizedConcept = t(ch.conceptTag);

    const maxChoiceLen = Math.max(...ch.choices.map((c) => c.label.length), 0);
    const optionGridCols =
      ch.choices.length === 2 && maxChoiceLen <= 38
        ? 2
        : ch.choices.length === 4 && maxChoiceLen <= 38
          ? 2
          : ch.choices.length === 3 && maxChoiceLen <= 22
            ? 3
            : 1;
    const selectedChoice = chosenIdx !== undefined ? ch.choices[chosenIdx] : null;

    return (
      <motion.section
        key={ch.id}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        className={`intuition-stage-block ${isCorrect ? "is-correct" : chosen ? "is-wrong" : ""}`}
      >
        {showHeaderTitle && (
          <div className="intuition-block-label">
            <span className="intuition-step-num">{String(idx + 1).padStart(2, "0")}</span>
            <span className="intuition-concept-tag">
              <InlineMathLabel text={localizedConcept} />
            </span>
            {isCorrect && (
              <span className="intuition-clear-pill">
                <Check size={12} />
                {t("直觉命中")}
              </span>
            )}
          </div>
        )}

        <div className="intuition-code-frame">
          <div className="intuition-code-bar">
            <span className="intuition-code-meta">
              <span className="intuition-code-title">
                <InlineMathLabel text={localizedConcept} />
              </span>
              <span className="intuition-code-sep">·</span>
              <span className="intuition-code-range">
                {startLine === endLine
                  ? t("第 {0} 行", targetLine)
                  : t("第 {0}–{1} 行", startLine, endLine)}
              </span>
            </span>
            <span className={`intuition-code-prompt ${isCorrect ? "is-ok" : chosen ? "is-wrong" : ""}`}>
              {isCorrect
                ? t("✓ 第 {0} 行已就位", targetLine)
                : t("选出第 {0} 行核心逻辑", targetLine)}
            </span>
          </div>

          <div className="intuition-code-body">
            {dedented.beforeLines.map((line, i) => (
              <div key={`b-${i}`} className="intuition-code-row is-context">
                <span className="intuition-lineno" aria-hidden="true">{startLine + i}</span>
                <code>
                  <HighlightedCode text={line || " "} />
                </code>
              </div>
            ))}
            <div className={`intuition-code-row is-target ${isCorrect ? "is-filled" : chosen ? "is-wrong" : ""}`}>
              <span className="intuition-lineno" aria-hidden="true">{targetLine}</span>
              <code>
                <span>{dedented.indent}</span>
                {ch.prefix && <HighlightedCode text={ch.prefix} />}
                <motion.span
                  key={chosen ? chosen.label : "empty"}
                  initial={{ opacity: 0.72, scale: 0.985 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.18 }}
                  className={`intuition-slot ${!chosen ? "is-awaiting" : ""}`}
                >
                  {chosen ? <HighlightedCode text={chosen.label} /> : t("填入最符合直觉的核心表达")}
                </motion.span>
                {ch.suffix && <HighlightedCode text={ch.suffix} />}
              </code>
            </div>
            {dedented.afterLines.map((line, i) => (
              <div key={`a-${i}`} className="intuition-code-row is-context">
                <span className="intuition-lineno" aria-hidden="true">{targetLine + 1 + i}</span>
                <code>
                  <HighlightedCode text={line || " "} />
                </code>
              </div>
            ))}
          </div>
        </div>

        <div
          className={`intuition-option-deck ${optionGridCols > 1 ? `is-grid-${optionGridCols}` : ""}`}
          role="group"
          aria-label={localizedConcept}
        >
          {ch.choices.map((choice, cIdx) => {
            const isSelected = chosenIdx === cIdx;
            const stateCls = isSelected
              ? choice.isCorrect
                ? "is-correct"
                : "is-wrong"
              : "";
            return (
              <button
                key={`${ch.id}-${cIdx}`}
                type="button"
                aria-pressed={isSelected}
                className={`intuition-option-btn ${stateCls}`}
                onClick={() => pickChoice(ch.id, cIdx, choice.isCorrect)}
              >
                <span className="intuition-option-main">
                  <span className="intuition-choice-key" aria-hidden="true">
                    {CHOICE_LETTERS[cIdx] ?? cIdx + 1}
                  </span>
                  <code>
                    <HighlightedCode text={choice.label} />
                  </code>
                </span>
                {isSelected && (
                  <span className="intuition-option-icon" aria-hidden="true">
                    {choice.isCorrect ? <CheckCircle2 size={17} /> : <XCircle size={17} />}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <AnimatePresence initial={false}>
          {selectedChoice && (
            <motion.div
              key={`${ch.id}-fb-${chosenIdx}`}
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className={`intuition-option-feedback ${selectedChoice.isCorrect ? "is-ok" : "is-nudge"}`}
            >
              <span className="intuition-feedback-tag">
                {selectedChoice.isCorrect ? t("✓ 命中直觉") : t("再想一步")}
              </span>
              <div className="intuition-feedback-body">
                <MarkdownContent>{selectedChoice.hint}</MarkdownContent>
              </div>
              {selectedChoice.isCorrect && nextUnsolved >= 0 && (
                <button
                  type="button"
                  className="intuition-next-step-btn"
                  onClick={() => {
                    playSfx("tab");
                    setActiveIndex(nextUnsolved);
                  }}
                >
                  {t("下一处直觉")}
                  <ArrowRight size={13} />
                </button>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.section>
    );
  }

  const visibleChallenges =
    viewMode === "focus" && totalChallenges > 0
      ? [{ ch: playbook.challenges[safeActiveIndex], idx: safeActiveIndex }]
      : playbook.challenges.map((ch, idx) => ({ ch, idx }));

  return (
    <div className="intuition-cockpit">
      <div className="intuition-stage-scroll">
        <div className="intuition-stage-inner">
          {/* Calm header strip — no awkward badge pill */}
          <div className="intuition-header-strip">
            <h2 className="intuition-header-title">{t("核心直觉")}</h2>
            <div className="intuition-header-actions">
              <button
                type="button"
                className="button button-small"
                onClick={() => void copyAnalogyPrompt()}
              >
                <Bot size={13} />
                {copiedAnalogy ? t("已复制类比提示词") : t("生活类比问 Web AI")}
              </button>
              <button
                type="button"
                className={`button button-small ${mastered ? "button-solved" : ""}`}
                onClick={handleToggleMastered}
              >
                <CheckCircle2 size={13} />
                {mastered ? t("核心直觉已看懂") : t("标记已看懂")}
              </button>
            </div>
          </div>

          {/* Editorial mental-model prose & clean borderless-stripe Key Takeaway */}
          <header className="intuition-editorial">
            <div className="intuition-spark">
              <MarkdownContent>{playbook.spark}</MarkdownContent>
            </div>
            {playbook.takeaway && (
              <div className="intuition-takeaway">
                <span className="intuition-takeaway-label">{t("一句话记住")}</span>
                <div className="intuition-takeaway-body">
                  <MarkdownContent>{playbook.takeaway}</MarkdownContent>
                </div>
              </div>
            )}
          </header>

          {totalChallenges > 0 ? (
            <div className="intuition-challenges">
              <div className="intuition-progress-head">
                <div className="intuition-progress-meter">
                  <div className="intuition-progress-segments" aria-hidden="true">
                    {playbook.challenges.map((ch, idx) => {
                      const cIdx = picked[ch.id];
                      const ok = cIdx !== undefined && ch.choices[cIdx]?.isCorrect;
                      const wrong = cIdx !== undefined && !ok;
                      const isCur = viewMode === "focus" && idx === safeActiveIndex;
                      return (
                        <button
                          key={ch.id}
                          type="button"
                          tabIndex={-1}
                          className={`intuition-seg ${ok ? "is-ok" : wrong ? "is-wrong" : ""} ${isCur ? "is-current" : ""}`}
                          onClick={() => {
                            playSfx("tab");
                            setActiveIndex(idx);
                            setViewMode("focus");
                          }}
                        />
                      );
                    })}
                  </div>
                  <span className="intuition-progress-label">
                    {t("{0} / {1} 已掌握", solvedCount, totalChallenges)}
                  </span>
                  {Object.keys(picked).length > 0 && (
                    <button
                      type="button"
                      className="icon-button"
                      title={t("重新挑战")}
                      aria-label={t("重新挑战")}
                      onClick={() => {
                        playSfx("tick");
                        setPicked({});
                      }}
                    >
                      <RotateCcw size={13} />
                    </button>
                  )}
                </div>

                {totalChallenges > 1 && (
                  <div className="intuition-view-toggle" role="group" aria-label={t("显示方式")}>
                    <button
                      type="button"
                      className={viewMode === "focus" ? "is-active" : ""}
                      onClick={() => {
                        playSfx("tab");
                        setViewMode("focus");
                      }}
                    >
                      {t("专注单步")}
                    </button>
                    <button
                      type="button"
                      className={viewMode === "all" ? "is-active" : ""}
                      onClick={() => {
                        playSfx("tab");
                        setViewMode("all");
                      }}
                    >
                      {t("展开全部")}
                    </button>
                  </div>
                )}
              </div>

              {totalChallenges > 1 && (
                <div
                  className={`intuition-stepper-tabs is-cols-${stepGridCols}`}
                  role="tablist"
                  aria-label={t("核心直觉检查点")}
                >
                  {playbook.challenges.map((ch, idx) => {
                    const cIdx = picked[ch.id];
                    const isSolved = cIdx !== undefined && ch.choices[cIdx]?.isCorrect;
                    const isActive = viewMode === "focus" && idx === safeActiveIndex;
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        className={`intuition-step-tab ${isActive ? "is-active" : ""} ${isSolved ? "is-solved" : ""}`}
                        onClick={() => {
                          playSfx("tab");
                          setActiveIndex(idx);
                          setViewMode("focus");
                        }}
                      >
                        {isActive && (
                          <motion.span
                            layoutId={`intuition-step-pill-${taskId}`}
                            className="intuition-step-pill-bg"
                            transition={{ type: "spring", stiffness: 420, damping: 32 }}
                          />
                        )}
                        <span className="intuition-step-tab-num">{String(idx + 1).padStart(2, "0")}</span>
                        <span className="intuition-step-tab-title">
                          <InlineMathLabel text={t(ch.conceptTag)} />
                        </span>
                        {isSolved ? (
                          <span className="intuition-step-check" aria-hidden="true">✓</span>
                        ) : (
                          <span className={`intuition-step-dot ${isActive ? "is-active" : ""}`} aria-hidden="true" />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="intuition-stages-list">
                {visibleChallenges.map(({ ch, idx }) =>
                  renderCheckpointStage(ch, idx, viewMode === "all"),
                )}
              </div>
            </div>
          ) : (
            <div className="intuition-empty-card">
              <p className="muted">
                {t("这道题还没有参考代码块，你可以点上方「生活类比问 Web AI」快速建立直觉，或直接切回完整代码动手实验。")}
              </p>
            </div>
          )}
        </div>
      </div>

      <footer className={`intuition-action-dock ${allCleared ? "is-cleared" : ""}`}>
        <div className="intuition-dock-copy">
          <span className="intuition-dock-status">
            {allCleared
              ? t("✦ 核心直觉全通！点击载入完整代码运行测试")
              : t("直觉打通后一键切回完整工程验证")}
          </span>
          {viewMode === "focus" && totalChallenges > 0 && (
            <span className="intuition-dock-kbd">
              {totalChallenges > 1
                ? t("快捷键 1–3 选答 · ← → 切步")
                : t("快捷键 1–3 选答")}
            </span>
          )}
        </div>
        <div className="intuition-footer-actions">
          <button type="button" className="button button-small" onClick={onSwitchToCode}>
            <Code2 size={14} />
            {t("切回完整代码")}
          </button>
          {playbook.referenceCode && onLoadFullCodeAndRun && (
            <button
              type="button"
              className={`button button-small ${allCleared ? "button-primary" : "intuition-load-btn"}`}
              onClick={() => onLoadFullCodeAndRun(playbook.referenceCode)}
            >
              <Play size={13} />
              {t("载入完整代码并跑通测试")}
              <ArrowRight size={13} />
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}
