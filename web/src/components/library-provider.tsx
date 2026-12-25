"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { api, errorMessage, Library, migrateLegacyRecords, type Progress } from "@/lib/api";
import { reconcileLibrary, withTaskProgress } from "@/lib/library-state";
import type { Account } from "@/lib/auth-server";

type LibraryView = "compact" | "search";

type LibraryContextValue = Library & {
  account: Account | null;
  isLoading: boolean;
  error: string;
  warning: string;
  refresh: (targetView?: LibraryView) => Promise<void>;
  ensureSearchView: () => Promise<void>;
  seedLibrary: (initial: Library) => void;
  markTaskOpened: (taskId: string, openedAt: string) => void;
  saveCategoryOrder: (categoryIds: string[]) => Promise<void>;
  updateTaskProgress: (taskId: string, progress: Partial<Progress>) => void;
};

const LibraryContext = createContext<LibraryContextValue | null>(null);
const IdentityContext = createContext<Pick<LibraryContextValue, "account" | "warning"> | null>(null);
const ActionsContext = createContext<Pick<LibraryContextValue, "refresh" | "ensureSearchView" | "seedLibrary" | "markTaskOpened" | "saveCategoryOrder" | "updateTaskProgress"> | null>(null);
const StructureContext = createContext<Pick<LibraryContextValue, "categories" | "study_plans" | "isLoading"> | null>(null);
const CATEGORY_ORDER_CHANGED = "torchcode_category_order_changed";

export function LibraryProvider({ account, children }: { account: Account | null; children: React.ReactNode }) {
  const pathname = usePathname();
  const isLibraryNeeded =
    !pathname.startsWith("/architecture") &&
    pathname !== "/documents" &&
    pathname !== "/me" &&
    pathname !== "/wishlist" &&
    pathname !== "/visual-assets" &&
    pathname !== "/environments";
  const [library, setLibrary] = useState<Library>({ database_id: "", categories: [], tasks: [] });
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const generation = useRef(0);
  const loadedView = useRef<"" | LibraryView>("");
  const lastRefreshedAt = useRef(0);
  const searchUpgrade = useRef<Promise<void> | null>(null);
  const migration = useRef<{ databaseId: string; result: ReturnType<typeof migrateLegacyRecords> } | null>(null);

  const refresh = useCallback(async (requestedView?: LibraryView) => {
    const view: LibraryView = requestedView ?? (loadedView.current === "search" ? "search" : "compact");
    const current = ++generation.current;
    if (loadedView.current !== view && !loadedView.current) setIsLoading(true);
    try {
      let nextLibrary = await api<Library>(`/library?view=${view}`);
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
        if (migrated) nextLibrary = await api<Library>(`/library?view=${view}`);
        migrationWarning = warning;
      }
      if (current !== generation.current) return;
      setLibrary((previous) => reconcileLibrary(previous, nextLibrary));
      loadedView.current = view;
      lastRefreshedAt.current = Date.now();
      setWarning(migrationWarning);
      setError("");
    } catch (error) {
      if (current === generation.current) setError(errorMessage(error));
      throw error;
    } finally {
      if (current === generation.current) setIsLoading(false);
    }
  }, [account?.role]);

  const seedLibrary = useCallback((initial: Library) => {
    if (!initial || !initial.tasks.length) return;
    if (loadedView.current) return;
    loadedView.current = "compact";
    lastRefreshedAt.current = Date.now();
    setLibrary((previous) => (previous.tasks.length ? previous : initial));
    setIsLoading(false);
  }, []);

  const ensureSearchView = useCallback(async () => {
    if (loadedView.current === "search") return;
    if (!searchUpgrade.current) {
      const promise = refresh("search").finally(() => {
        if (searchUpgrade.current === promise) searchUpgrade.current = null;
      });
      searchUpgrade.current = promise;
    }
    return searchUpgrade.current;
  }, [refresh]);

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

  const updateTaskProgress = useCallback((taskId: string, progress: Partial<Progress>) => {
    setLibrary((current) => withTaskProgress(current, taskId, progress));
  }, []);

  useEffect(() => {
    if (!isLibraryNeeded) return;
    if (pathname === "/problems") {
      // ProblemLibrary seeds fresh SSR compact data synchronously on mount; only fetch if unseeded or stale.
      if (loadedView.current && Date.now() - lastRefreshedAt.current < 15_000) return;
      const timer = window.setTimeout(() => {
        if (!loadedView.current || Date.now() - lastRefreshedAt.current >= 15_000) {
          void refresh().catch(() => undefined);
        }
      }, 1500);
      return () => window.clearTimeout(timer);
    }
    if (pathname.startsWith("/problems/")) {
      if (loadedView.current) return;
      const timer = window.setTimeout(() => { void refresh("compact").catch(() => undefined); }, 1500);
      return () => window.clearTimeout(timer);
    }
    if (loadedView.current && Date.now() - lastRefreshedAt.current < 30_000) return;
    void refresh().catch(() => undefined);
  }, [isLibraryNeeded, pathname, refresh]);

  useEffect(() => {
    if (!isLibraryNeeded) return;
    const refreshLibrary = () => { void refresh().catch(() => undefined); };
    let lastHiddenAt = 0;
    const onVisibility = () => {
      if (document.hidden) lastHiddenAt = Date.now();
      else if (lastHiddenAt && Date.now() - lastRefreshedAt.current >= 30_000) refreshLibrary();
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
  }, [account, isLibraryNeeded, refresh]);

  const identity = useMemo(() => ({ account, warning }), [account, warning]);
  const actions = useMemo(() => ({ refresh, ensureSearchView, seedLibrary, saveCategoryOrder, markTaskOpened, updateTaskProgress }), [refresh, ensureSearchView, seedLibrary, saveCategoryOrder, markTaskOpened, updateTaskProgress]);
  const structure = useMemo(() => ({ categories: library.categories, study_plans: library.study_plans, isLoading }), [library.categories, library.study_plans, isLoading]);
  const value = useMemo(() => ({ ...library, ...identity, ...actions, isLoading, error }), [library, identity, actions, isLoading, error]);
  return <IdentityContext.Provider value={identity}><ActionsContext.Provider value={actions}><StructureContext.Provider value={structure}>
    <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>
  </StructureContext.Provider></ActionsContext.Provider></IdentityContext.Provider>;
}

export function useLibrary() {
  const value = useContext(LibraryContext);
  if (!value) throw new Error("LibraryProvider is required");
  return value;
}

export function useLibraryIdentity() {
  const value = useContext(IdentityContext);
  if (!value) throw new Error("LibraryProvider is required");
  return value;
}

export function useLibraryActions() {
  const value = useContext(ActionsContext);
  if (!value) throw new Error("LibraryProvider is required");
  return value;
}

export function useLibraryStructure() {
  const value = useContext(StructureContext);
  if (!value) throw new Error("LibraryProvider is required");
  return value;
}
