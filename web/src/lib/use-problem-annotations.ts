"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorMessage, taskCacheKey } from "./api";
import type { ProblemAnnotation } from "./problem-annotations";

type PendingChange = [string, ProblemAnnotation | null];

export function useProblemAnnotations(taskId: string, readOnly: boolean) {
  const [annotations, setAnnotations] = useState<ProblemAnnotation[]>([]);
  const [isReady, setIsReady] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [reload, setReload] = useState(0);
  const pending = useRef(new Map<string, ProblemAnnotation | null>());
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const cacheKey = taskCacheKey("draft", taskId) + ":annotations";
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const cachePending = useCallback(() => {
    try {
      localStorage.setItem(cacheKey, JSON.stringify([...pending.current]));
    } catch {
      /* The save error stays visible. */
    }
  }, [cacheKey]);

  const flush = useCallback(async () => {
    const changes = [...pending.current];
    if (!changes.length || readOnly) return;
    const operation = queue.current
      .catch(() => undefined)
      .then(async () => {
        setIsSaving(true);
        for (const [id, annotation] of changes) {
          await api(
            `/tasks/${encodeURIComponent(taskId)}/annotations/${encodeURIComponent(id)}`,
            {
              method: annotation ? "PUT" : "DELETE",
              ...(annotation ? { body: JSON.stringify(annotation) } : {}),
            },
          );
          if (pending.current.get(id) === annotation)
            pending.current.delete(id);
          cachePending();
        }
        setSaveError("");
      });
    queue.current = operation;
    try {
      await operation;
    } catch (error) {
      setSaveError(errorMessage(error));
    } finally {
      setIsSaving(false);
    }
  }, [taskId, readOnly, cachePending]);

  useEffect(() => {
    const controller = new AbortController();
    void api<{ annotations: ProblemAnnotation[] }>(
      `/tasks/${encodeURIComponent(taskId)}/annotations`,
      { signal: controller.signal },
    )
      .then(({ annotations: saved }) => {
        if (controller.signal.aborted) return;
        let recovered: PendingChange[] = [];
        try {
          const cached: unknown = JSON.parse(
            localStorage.getItem(cacheKey) || "[]",
          );
          if (Array.isArray(cached))
            recovered = cached.filter(
              (entry): entry is PendingChange =>
                Array.isArray(entry) &&
                entry.length === 2 &&
                typeof entry[0] === "string" &&
                (entry[1] === null ||
                  (typeof entry[1] === "object" &&
                    entry[1].id === entry[0] &&
                    typeof entry[1].quote === "string" &&
                    typeof entry[1].note === "string" &&
                    ["problem", "solution"].includes(entry[1].section) &&
                    ["zh-CN", "en"].includes(entry[1].locale) &&
                    ["yellow", "green", "blue", "rose"].includes(
                      entry[1].color,
                    ))),
            );
        } catch {
          /* Optional recovery. */
        }
        const merged = new Map(
          saved.map((annotation) => [annotation.id, annotation]),
        );
        for (const [id, annotation] of recovered) {
          pending.current.set(id, annotation);
          if (annotation) merged.set(id, annotation);
          if (!annotation) merged.delete(id);
        }
        setAnnotations([...merged.values()]);
        setIsReady(true);
        setSaveError("");
        if (recovered.length) void flush();
      })
      .catch((error) => {
        if (!controller.signal.aborted) setSaveError(errorMessage(error));
      });
    return () => controller.abort();
  }, [taskId, cacheKey, flush, reload]);

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      void flush();
    },
    [flush],
  );

  function scheduleSave(id: string, annotation: ProblemAnnotation | null) {
    pending.current.set(id, annotation);
    cachePending();
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 500);
  }

  function saveAnnotation(annotation: ProblemAnnotation) {
    if (readOnly || !isReady) return;
    setAnnotations((current) =>
      current.some((item) => item.id === annotation.id)
        ? current.map((item) => (item.id === annotation.id ? annotation : item))
        : [...current, annotation],
    );
    scheduleSave(annotation.id, annotation);
  }

  function deleteAnnotation(id: string) {
    if (readOnly || !isReady) return;
    setAnnotations((current) => current.filter((item) => item.id !== id));
    scheduleSave(id, null);
  }

  function clearAllAnnotations() {
    if (readOnly || !isReady) return;
    clearTimeout(timer.current);
    pending.current.clear();
    cachePending();
    setAnnotations([]);
    const operation = queue.current
      .catch(() => undefined)
      .then(async () => {
        setIsSaving(true);
        await api(`/tasks/${encodeURIComponent(taskId)}/annotations`, {
          method: "DELETE",
        });
        setSaveError("");
      });
    queue.current = operation;
    void operation
      .catch((error) => setSaveError(errorMessage(error)))
      .finally(() => setIsSaving(false));
  }

  function retry() {
    if (!isReady) setReload((current) => current + 1);
    if (isReady) void flush();
  }

  return {
    annotations,
    isReady,
    isSaving,
    saveError,
    saveAnnotation,
    deleteAnnotation,
    clearAllAnnotations,
    flush,
    retry,
  };
}
