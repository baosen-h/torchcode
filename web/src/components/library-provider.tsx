"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { api, errorMessage, Library, migrateLegacyRecords } from "@/lib/api";
import type { Account } from "@/lib/auth-server";

type LibraryContextValue = Library & {
  account: Account | null;
  isLoading: boolean;
  error: string;
  warning: string;
  refresh: () => Promise<void>;
  markTaskOpened: (taskId: string, openedAt: string) => void;
  saveCategoryOrder: (categoryIds: string[]) => Promise<void>;
};

const LibraryContext = createContext<LibraryContextValue | null>(null);
const CATEGORY_ORDER_CHANGED = "torchcode_category_order_changed";

export function LibraryProvider({ account, children }: { account: Account | null; children: React.ReactNode }) {
  const [library, setLibrary] = useState<Library>({ database_id: "", categories: [], tasks: [] });
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const generation = useRef(0);
  const migration = useRef<{ databaseId: string; result: ReturnType<typeof migrateLegacyRecords> } | null>(null);

  const refresh = useCallback(async () => {
    const current = ++generation.current;
    try {
      let nextLibrary = await api<Library>("/library");
      const apiVersion = nextLibrary.api_version ?? (await api<{ api_version?: number }>("/health")).api_version;
      if ((apiVersion || 0) < 3) throw new Error("后台版本较旧，请重新运行启动器以更新服务。");
      const databaseId = nextLibrary.database_id;
      let migrationWarning = "";
      if (account?.role !== "member" && account?.role !== "guest") {
        if (migration.current?.databaseId !== databaseId) {
          migration.current = { databaseId, result: migrateLegacyRecords(databaseId) };
        }
        const inFlightMigration = migration.current;
        const { migrated, warning } = await inFlightMigration.result;
        if (migration.current === inFlightMigration) migration.current = null;
        if (migrated) nextLibrary = await api<Library>("/library");
        migrationWarning = warning;
      }
      if (current !== generation.current) return;
      setLibrary(nextLibrary);
      setWarning(migrationWarning);
      setError("");
    } catch (error) {
      if (current === generation.current) setError(errorMessage(error));
      throw error;
    } finally {
      if (current === generation.current) setIsLoading(false);
    }
  }, [account?.role]);

  const saveCategoryOrder = useCallback(async (categoryIds: string[]) => {
    await api("/categories/order", { method: "PUT", body: JSON.stringify({ category_ids: categoryIds }) });
    try { localStorage.setItem(CATEGORY_ORDER_CHANGED, crypto.randomUUID()); }
    catch { /* Other tabs still refresh when focused. */ }
    await refresh();
  }, [refresh]);

  const markTaskOpened = useCallback((taskId: string, openedAt: string) => {
    setLibrary((current) => {
      const task = current.tasks.find((item) => item.id === taskId);
      if (!task || (task.progress.last_opened_at ?? "") >= openedAt) return current;
      const tasks = current.tasks.map((item) => item.id === taskId
        ? { ...item, progress: { ...item.progress, last_opened_at: openedAt } } : item);
      return { ...current, tasks };
    });
  }, []);

  useEffect(() => { void refresh().catch(() => undefined); }, [refresh]);
  useEffect(() => {
    const refreshLibrary = () => { void refresh().catch(() => undefined); };
    let lastHiddenAt = 0;
    const onVisibility = () => {
      if (document.hidden) lastHiddenAt = Date.now();
      else if (lastHiddenAt && Date.now() - lastHiddenAt >= 2000) refreshLibrary();
    };
    const onStorage = (event: StorageEvent) => { if (event.key === CATEGORY_ORDER_CHANGED) refreshLibrary(); };
    const onPageShow = (event: PageTransitionEvent) => { if (account && event.persisted) refreshLibrary(); };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [account, refresh]);

  return <LibraryContext.Provider value={{ ...library, account, isLoading, error, warning, refresh, saveCategoryOrder, markTaskOpened }}>{children}</LibraryContext.Provider>;
}

export function useLibrary() {
  const value = useContext(LibraryContext);
  if (!value) throw new Error("LibraryProvider is required");
  return value;
}
