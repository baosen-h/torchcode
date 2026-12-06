"use client";

import Link from "next/link";
import { useEffect, useEffectEvent, useState } from "react";
import { ArrowRight, Compass, Shuffle } from "lucide-react";
import { type Category, problemTitle, type Task } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import { pickFreshProblem } from "@/lib/random-problem";

const storageKey = "torchcode:last-random-problem";

export function RandomProblem({ tasks, categories = [], isHidden }: { tasks: Task[]; categories?: Category[]; isHidden: boolean }) {
  const { locale, categoryLabel } = useLanguage();
  const zh = locale === "zh-CN";
  const [taskId, setTaskId] = useState("");
  const task = tasks.find((entry) => entry.id === taskId);

  function draw() {
    let previous = taskId;
    try { previous ||= sessionStorage.getItem(storageKey) ?? ""; }
    catch { /* Drawing still works with browser storage disabled. */ }
    const seed = crypto.getRandomValues(new Uint32Array(1))[0];
    const selected = pickFreshProblem(tasks, seed, previous);
    if (!selected) return;
    try { sessionStorage.setItem(storageKey, selected.id); }
    catch { /* Only the current visit remembers the draw. */ }
    setTaskId(selected.id);
  }

  const drawAfterNavigation = useEffectEvent(draw);
  const hasSelection = Boolean(task);
  useEffect(() => {
    if (!hasSelection) drawAfterNavigation();
  }, [hasSelection]);
  useEffect(() => {
    function redrawOnRestore(event: PageTransitionEvent) {
      if (event.persisted) drawAfterNavigation();
    }
    window.addEventListener("pageshow", redrawOnRestore);
    return () => window.removeEventListener("pageshow", redrawOnRestore);
  }, []);

  if (!task || isHidden) return null;
  const isFresh = task.progress.status === "todo" && !task.progress.last_opened_at;
  const firstCategory = categories.find((category) => task.category_ids.includes(category.id));

  return <section className="random-problem" aria-label={zh ? "发现一个新主题" : "Discover something new"}>
    <div className="random-problem-pick">
      <span className="random-problem-label"><Compass size={14} aria-hidden="true" />{zh ? "随机推荐" : "Pick"}</span>
      <h2 aria-live="polite">{problemTitle(task, locale)}</h2>
      {firstCategory && <em className="discovery-topic-tag">{categoryLabel(firstCategory)}</em>}
      {isFresh && <em className="discovery-fresh-tag">{zh ? "未探索" : "Fresh"}</em>}
    </div>
    <div className="random-problem-actions">
      <button type="button" className="text-button" disabled={tasks.length < 2} onClick={draw}>
        <Shuffle size={14} aria-hidden="true" />{zh ? "换一个" : "Next"}
      </button>
      <Link className="button button-small" href={"/problems/" + encodeURIComponent(task.id)}>
        {zh ? "去做" : "Open"}<ArrowRight size={14} />
      </Link>
    </div>
  </section>;
}
