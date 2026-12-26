"use client";

import { useEffect, useRef, useState } from "react";
import { FileCode2, FileText } from "lucide-react";
import { apiRequestHeaders } from "@/lib/api";
import { documentContentUrl, documentTitle, type StoredDocument } from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";

const PDF_ASSETS = "/pdf-assets/";
const COVER_DB_NAME = "torchcode-doc-covers-v1";
const COVER_STORE_NAME = "covers";
const MAX_CONCURRENT_RENDERS = 2;

const memoryCoverCache = new Map<string, string>();
let activeRenders = 0;
const renderQueue: Array<() => void> = [];

function enqueueRender<T>(task: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = () => {
      activeRenders += 1;
      task()
        .then(resolve, reject)
        .finally(() => {
          activeRenders -= 1;
          const next = renderQueue.shift();
          if (next) next();
        });
    };
    if (activeRenders < MAX_CONCURRENT_RENDERS) {
      run();
    } else {
      renderQueue.push(run);
    }
  });
}

let coverDbPromise: Promise<IDBDatabase | null> | null = null;

function openCoverDb(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || !("indexedDB" in window)) return Promise.resolve(null);
  if (coverDbPromise) return coverDbPromise;
  coverDbPromise = new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(COVER_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(COVER_STORE_NAME)) {
          db.createObjectStore(COVER_STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        coverDbPromise = null;
        resolve(null);
      };
    } catch {
      coverDbPromise = null;
      resolve(null);
    }
  });
  return coverDbPromise;
}

async function readCachedCover(cacheKey: string): Promise<string | null> {
  const mem = memoryCoverCache.get(cacheKey);
  if (mem) return mem;
  const db = await openCoverDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(COVER_STORE_NAME, "readonly");
      const req = tx.objectStore(COVER_STORE_NAME).get(cacheKey);
      req.onsuccess = () => {
        const value = typeof req.result === "string" ? req.result : null;
        if (value) memoryCoverCache.set(cacheKey, value);
        resolve(value);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeCachedCover(cacheKey: string, dataUrl: string): Promise<void> {
  memoryCoverCache.set(cacheKey, dataUrl);
  const db = await openCoverDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(COVER_STORE_NAME, "readwrite");
      tx.objectStore(COVER_STORE_NAME).put(dataUrl, cacheKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function renderPdfFirstPageCover(url: string): Promise<string> {
  const pdf = await import("pdfjs-dist");
  pdf.GlobalWorkerOptions.workerSrc = PDF_ASSETS + "build/pdf.worker.min.mjs";
  const loading = pdf.getDocument({
    url,
    httpHeaders: apiRequestHeaders(),
    withCredentials: true,
    enableXfa: false,
    cMapUrl: PDF_ASSETS + "cmaps/",
    cMapPacked: true,
    standardFontDataUrl: PDF_ASSETS + "standard_fonts/",
    wasmUrl: PDF_ASSETS + "wasm/",
    iccUrl: PDF_ASSETS + "iccs/",
    disableAutoFetch: true,
    disableStream: false,
  });
  try {
    const doc = await loading.promise;
    const page = await doc.getPage(1);
    const baseViewport = page.getViewport({ scale: 1 });
    const targetWidth = 340;
    const scale = targetWidth / Math.max(1, baseViewport.width);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, canvas, viewport }).promise;
    const dataUrl = canvas.toDataURL("image/webp", 0.86);
    page.cleanup();
    return dataUrl;
  } finally {
    void loading.destroy().catch(() => undefined);
  }
}

export function DocumentBookCover({ document: item }: { document: StoredDocument }) {
  const { locale, t } = useLanguage();
  const isPdfLike = item.format === "pdf" || (item.format === "doc" && !item.preview_error);
  const cacheKey = `${item.id}:${item.size}`;
  const hostRef = useRef<HTMLDivElement>(null);
  const [coverUrl, setCoverUrl] = useState<string | null>(() => memoryCoverCache.get(cacheKey) ?? null);
  const [isVisible, setIsVisible] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);

  useEffect(() => {
    if (!isPdfLike || coverUrl) return;
    const el = hostRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setIsVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "240px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [isPdfLike, coverUrl]);

  useEffect(() => {
    if (!isPdfLike || !isVisible || coverUrl || hasFailed) return;
    let cancelled = false;
    void (async () => {
      const cached = await readCachedCover(cacheKey);
      if (cancelled) return;
      if (cached) {
        setCoverUrl(cached);
        return;
      }
      try {
        const rendered = await enqueueRender(() =>
          renderPdfFirstPageCover(documentContentUrl(item, "preview")),
        );
        if (cancelled) return;
        setCoverUrl(rendered);
        void writeCachedCover(cacheKey, rendered);
      } catch {
        if (!cancelled) setHasFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isPdfLike, isVisible, coverUrl, hasFailed, cacheKey, item]);

  const displayTitle = documentTitle(item, locale);

  return (
    <div ref={hostRef} className={`book-cover-stage format-stage-${item.format}`}>
      <span className="book-spine-crease" aria-hidden="true" />
      {isPdfLike && coverUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={coverUrl}
          alt={displayTitle}
          className="book-cover-img"
          loading="lazy"
          decoding="async"
        />
      ) : (
        <div className="book-cover-paper">
          <div className="book-cover-paper-header">
            <span className={`book-format-badge format-${item.format}`}>
              {item.format === "md" ? <FileCode2 size={12} /> : <FileText size={12} />}
              {item.format.toUpperCase()}
            </span>
          </div>
          <p className="book-cover-paper-title">{displayTitle}</p>
          <div className="book-cover-paper-lines" aria-hidden="true">
            <span style={{ width: "86%" }} />
            <span style={{ width: "94%" }} />
            <span style={{ width: "74%" }} />
            <span style={{ width: "88%" }} />
            <span style={{ width: "58%" }} />
          </div>
          {isPdfLike && !hasFailed && (
            <span className="book-cover-loading-note">{t("加载封面…")}</span>
          )}
        </div>
      )}
      <span className={`book-cover-corner-badge format-${item.format}`}>
        {item.format.toUpperCase()}
      </span>
      {item.last_opened_at && (
        <span className="book-cover-page-badge">
          {item.format === "pdf" || item.format === "doc" ? t("第 {0} 页", item.page) : t("已读")}
        </span>
      )}
    </div>
  );
}
