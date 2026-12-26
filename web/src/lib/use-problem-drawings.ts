"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import type { DrawingStroke } from "@/lib/documents";
import type { DrawingBrushState } from "@/components/document-drawing-panel";

const DRAWING_PREFS_KEY = "torchcode:drawing:prefs";

export function useProblemDrawings(taskId: string, isGuest: boolean) {
  const [pages, setPages] = useState<Record<string, DrawingStroke[]>>({});
  const pagesRef = useRef<Record<string, DrawingStroke[]>>({});
  const [undoStack, setUndoStack] = useState<Record<string, DrawingStroke[]>[]>([]);
  const [redoStack, setRedoStack] = useState<Record<string, DrawingStroke[]>[]>([]);
  const [refineHint, setRefineHint] = useState("");
  const refineTimerRef = useRef<number | undefined>(undefined);
  const saveTimerRef = useRef<number | undefined>(undefined);
  const hasPendingSaveRef = useRef(false);

  const [brush, setBrushState] = useState<DrawingBrushState>({
    tool: "pen",
    color: "#f59e0b",
    size: 4,
    smartInk: true,
    autoText: true,
    showCandidateBar: true,
    handwritingLang: "zh-Hans",
    handwritingFont: "handwriting",
  });

  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(DRAWING_PREFS_KEY) || "null");
      if (saved && typeof saved === "object") {
        window.requestAnimationFrame(() => {
          setBrushState((prev) => ({
            ...prev,
            smartInk: typeof saved.smartInk === "boolean" ? saved.smartInk : prev.smartInk,
            autoText: typeof saved.autoText === "boolean" ? saved.autoText : prev.autoText,
            showCandidateBar: typeof saved.showCandidateBar === "boolean" ? saved.showCandidateBar : prev.showCandidateBar,
            handwritingLang:
              saved.handwritingLang === "en" || saved.handwritingLang === "zh-Hans"
                ? saved.handwritingLang
                : prev.handwritingLang,
            handwritingFont:
              saved.handwritingFont === "handwriting" ||
              saved.handwritingFont === "serif" ||
              saved.handwritingFont === "sans" ||
              saved.handwritingFont === "mono"
                ? saved.handwritingFont
                : prev.handwritingFont,
          }));
        });
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const setBrush = useCallback((next: DrawingBrushState) => {
    setBrushState(next);
    try {
      window.localStorage.setItem(
        DRAWING_PREFS_KEY,
        JSON.stringify({
          smartInk: next.smartInk,
          autoText: next.autoText,
          showCandidateBar: next.showCandidateBar,
          handwritingLang: next.handwritingLang,
          handwritingFont: next.handwritingFont,
        }),
      );
    } catch {
      // ignore storage errors
    }
  }, []);

  const flashRefineHint = useCallback((label: string) => {
    setRefineHint(label);
    window.clearTimeout(refineTimerRef.current);
    refineTimerRef.current = window.setTimeout(() => setRefineHint(""), 2400);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void api<{ pages?: Record<string, DrawingStroke[]> }>(
      `/tasks/${encodeURIComponent(taskId)}/drawings`,
      { signal: controller.signal, cache: "no-store" },
    )
      .then((res) => {
        if (controller.signal.aborted) return;
        const loaded = res?.pages || {};
        pagesRef.current = loaded;
        setPages(loaded);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [taskId]);

  const flush = useCallback(async () => {
    window.clearTimeout(saveTimerRef.current);
    if (!hasPendingSaveRef.current || isGuest) return;
    hasPendingSaveRef.current = false;
    try {
      await api(`/tasks/${encodeURIComponent(taskId)}/drawings`, {
        method: "PUT",
        body: JSON.stringify({ pages: pagesRef.current }),
        keepalive: true,
      });
    } catch {
      hasPendingSaveRef.current = true;
    }
  }, [isGuest, taskId]);

  const scheduleSave = useCallback(() => {
    if (isGuest) return;
    hasPendingSaveRef.current = true;
    window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      void flush();
    }, 600);
  }, [flush, isGuest]);

  useEffect(() => {
    const onPageHide = () => {
      void flush();
    };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      window.clearTimeout(refineTimerRef.current);
      window.clearTimeout(saveTimerRef.current);
      void flush();
    };
  }, [flush]);

  const commit = useCallback(
    (updater: (prev: Record<string, DrawingStroke[]>) => Record<string, DrawingStroke[]>) => {
      setPages((prev) => {
        const next = updater(prev);
        pagesRef.current = next;
        setUndoStack((stack) => [...stack.slice(-39), prev]);
        setRedoStack([]);
        scheduleSave();
        return next;
      });
    },
    [scheduleSave],
  );

  const addStroke = useCallback(
    (layerKey: string, stroke: DrawingStroke) => {
      commit((prev) => ({
        ...prev,
        [layerKey]: [...(prev[layerKey] || []), stroke],
      }));
    },
    [commit],
  );

  const eraseStroke = useCallback(
    (layerKey: string, strokeId: string) => {
      commit((prev) => {
        const list = prev[layerKey] || [];
        const nextList = list.filter((s) => s.id !== strokeId);
        if (nextList.length === list.length) return prev;
        return { ...prev, [layerKey]: nextList };
      });
    },
    [commit],
  );

  const replaceStrokes = useCallback(
    (layerKey: string, removeIds: string[], replacements: DrawingStroke[]) => {
      const removeSet = new Set(removeIds);
      commit((prev) => {
        const list = prev[layerKey] || [];
        const kept = list.filter((s) => !removeSet.has(s.id));
        return { ...prev, [layerKey]: [...kept, ...replacements] };
      });
    },
    [commit],
  );

  const clearLayers = useCallback(
    (layerKeys: string[]) => {
      commit((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const key of layerKeys) {
          if (next[key]?.length) {
            delete next[key];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    },
    [commit],
  );

  const undo = useCallback(() => {
    setUndoStack((stack) => {
      if (!stack.length) return stack;
      const previous = stack[stack.length - 1];
      setPages((current) => {
        pagesRef.current = previous;
        setRedoStack((r) => [...r.slice(-39), current]);
        scheduleSave();
        return previous;
      });
      return stack.slice(0, -1);
    });
  }, [scheduleSave]);

  const redo = useCallback(() => {
    setRedoStack((stack) => {
      if (!stack.length) return stack;
      const next = stack[stack.length - 1];
      setPages((current) => {
        pagesRef.current = next;
        setUndoStack((u) => [...u.slice(-39), current]);
        scheduleSave();
        return next;
      });
      return stack.slice(0, -1);
    });
  }, [scheduleSave]);

  const totalStrokeCount = useMemo(
    () => Object.values(pages).reduce((acc, list) => acc + list.length, 0),
    [pages],
  );

  return {
    pages,
    brush,
    setBrush,
    refineHint,
    flashRefineHint,
    canUndo: undoStack.length > 0,
    canRedo: redoStack.length > 0,
    totalStrokeCount,
    addStroke,
    eraseStroke,
    replaceStrokes,
    clearLayers,
    undo,
    redo,
    flush,
  };
}
