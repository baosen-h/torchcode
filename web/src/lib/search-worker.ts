"use client";

export type SearchableItem = {
  id: string;
  haystack: string;
};

type WorkerRequest = {
  reqId: number;
  query: string;
  items: SearchableItem[];
};

type WorkerResponse = {
  reqId: number;
  ids: string[];
};

const WORKER_SOURCE = `
self.onmessage = function(e) {
  var data = e.data || {};
  var query = String(data.query || '').trim().toLowerCase();
  var items = Array.isArray(data.items) ? data.items : [];
  if (!query) {
    self.postMessage({ reqId: data.reqId, ids: items.map(function(i){ return i.id; }) });
    return;
  }
  var tokens = query.split(/\\s+/).filter(Boolean);
  var ids = [];
  for (var i = 0; i < items.length; i++) {
    var text = items[i].haystack || '';
    var ok = true;
    for (var j = 0; j < tokens.length; j++) {
      if (text.indexOf(tokens[j]) === -1) { ok = false; break; }
    }
    if (ok) ids.push(items[i].id);
  }
  self.postMessage({ reqId: data.reqId, ids: ids });
};
`;

let sharedWorker: Worker | null = null;
let workerUnavailable = false;
let nextReqId = 1;
const pending = new Map<number, (ids: string[]) => void>();

function ensureSearchWorker(): Worker | null {
  if (typeof window === "undefined" || workerUnavailable || typeof Worker === "undefined") return null;
  if (sharedWorker) return sharedWorker;
  try {
    const blob = new Blob([WORKER_SOURCE], { type: "application/javascript" });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);
    URL.revokeObjectURL(url);
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const { reqId, ids } = event.data;
      const resolve = pending.get(reqId);
      if (resolve) {
        pending.delete(reqId);
        resolve(ids);
      }
    };
    worker.onerror = () => {
      workerUnavailable = true;
      sharedWorker?.terminate();
      sharedWorker = null;
    };
    sharedWorker = worker;
    return worker;
  } catch {
    workerUnavailable = true;
    return null;
  }
}

export function filterItemsSynchronously(items: SearchableItem[], query: string): string[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return items.map((item) => item.id);
  return items
    .filter((item) => tokens.every((token) => item.haystack.includes(token)))
    .map((item) => item.id);
}

/** Off-main-thread tokenized search with instant sync fallback for small lists or SSR. */
export function searchOffMainThread(items: SearchableItem[], query: string): Promise<string[]> {
  if (!query.trim() || items.length < 180) {
    return Promise.resolve(filterItemsSynchronously(items, query));
  }
  const worker = ensureSearchWorker();
  if (!worker) return Promise.resolve(filterItemsSynchronously(items, query));

  return new Promise<string[]>((resolve) => {
    const reqId = nextReqId++;
    pending.set(reqId, resolve);
    const payload: WorkerRequest = { reqId, query, items };
    worker.postMessage(payload);
  });
}
