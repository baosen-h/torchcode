"use client";

import { toast } from "sonner";

const PENDING_SYNC_KEY = "torchcode:pending-sync:v1";

type PendingMutation = {
  id: string;
  key: string;
  createdAt: number;
};

function readPendingQueue(): PendingMutation[] {
  try {
    const raw = window.localStorage.getItem(PENDING_SYNC_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writePendingQueue(items: PendingMutation[]) {
  try {
    if (!items.length) window.localStorage.removeItem(PENDING_SYNC_KEY);
    else window.localStorage.setItem(PENDING_SYNC_KEY, JSON.stringify(items.slice(-24)));
  } catch {
    /* optional */
  }
}

export function pendingSyncCount(): number {
  if (typeof window === "undefined") return 0;
  return readPendingQueue().length;
}

/**
 * Local-first optimistic mutation runner:
 * 1) Applies local UI update immediately (0ms perceived latency)
 * 2) Persists mutation intent to localStorage ledger
 * 3) Syncs to remote API in background; rolls back & offers Retry toast on failure
 */
export async function runOptimisticMutation<T>({
  key,
  applyOptimistic,
  rollback,
  commit,
  onSuccess,
  successMessage,
  errorMessagePrefix,
  retryLabel = "重试",
}: {
  key: string;
  applyOptimistic: () => void;
  rollback: () => void;
  commit: () => Promise<T>;
  onSuccess?: (result: T) => void;
  successMessage?: string;
  errorMessagePrefix?: string;
  retryLabel?: string;
}): Promise<T | null> {
  const mutationId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  applyOptimistic();
  const queue = readPendingQueue().filter((item) => item.key !== key);
  queue.push({ id: mutationId, key, createdAt: Date.now() });
  writePendingQueue(queue);

  try {
    const result = await commit();
    writePendingQueue(readPendingQueue().filter((item) => item.id !== mutationId));
    onSuccess?.(result);
    if (successMessage) toast.success(successMessage);
    return result;
  } catch (failure) {
    writePendingQueue(readPendingQueue().filter((item) => item.id !== mutationId));
    rollback();
    const detail = failure instanceof Error ? failure.message : String(failure);
    toast.error(errorMessagePrefix ? `${errorMessagePrefix}：${detail}` : detail, {
      action: {
        label: retryLabel,
        onClick: () => {
          void runOptimisticMutation({
            key,
            applyOptimistic,
            rollback,
            commit,
            onSuccess,
            successMessage,
            errorMessagePrefix,
            retryLabel,
          });
        },
      },
    });
    return null;
  }
}
