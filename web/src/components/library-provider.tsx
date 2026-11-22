"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { api, errorMessage, Library, migrateLegacyRecords } from "@/lib/api";

type LibraryContextValue = Library & {
  isLoading: boolean;
  error: string;
  warning: string;
  refresh: () => Promise<void>;
  saveCategoryOrder: (categoryIds: string[]) => Promise<void>;
};

const LibraryContext = createContext<LibraryContextValue | null>(null);
const CATEGORY_ORDER_CHANGED = "torchcode_category_order_changed";

export function LibraryProvider({ children }: { children: React.ReactNode }) {
  const [library, setLibrary] = useState<Library>({ database_id: "", categories: [], tasks: [] });
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const generation = useRef(0);

  const refresh = useCallback(async () => {
    const current = ++generation.current;
    try {
      const identity = await api<{ database_id: string; api_version?: number }>("/health");
      if ((identity.api_version || 0) < 3) throw new Error("后台版本较旧，请重新运行启动器以更新服务。");
      const migrationWarning = await migrateLegacyRecords(identity.database_id);
      const nextLibrary = await api<Library>("/library");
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
  }, []);

  const saveCategoryOrder = useCallback(async (categoryIds: string[]) => {
    await api("/categories/order", { method: "PUT", body: JSON.stringify({ category_ids: categoryIds }) });
    try { localStorage.setItem(CATEGORY_ORDER_CHANGED, crypto.randomUUID()); }
    catch { /* Other tabs still refresh when focused. */ }
    await refresh();
  }, [refresh]);

  useEffect(() => { void refresh().catch(() => undefined); }, [refresh]);
  useEffect(() => {
    const refreshLibrary = () => { void refresh().catch(() => undefined); };
    const onStorage = (event: StorageEvent) => { if (event.key === CATEGORY_ORDER_CHANGED) refreshLibrary(); };
    window.addEventListener("focus", refreshLibrary);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("focus", refreshLibrary);
      window.removeEventListener("storage", onStorage);
    };
  }, [refresh]);

  return <LibraryContext.Provider value={{ ...library, isLoading, error, warning, refresh, saveCategoryOrder }}>{children}</LibraryContext.Provider>;
}

export function useLibrary() {
  const value = useContext(LibraryContext);
  if (!value) throw new Error("LibraryProvider is required");
  return value;
}
