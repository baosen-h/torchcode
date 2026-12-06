"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
import { apiRequestHeaders } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import "pdfjs-dist/web/pdf_viewer.css";

const assets = "/pdf-assets/";

type Props = {
  url: string;
  initialPage: number;
  initialZoom: number;
  onView: (page: number, zoom: number, total: number) => void;
  onReady: (viewer: PDFViewer | null) => void;
};

export function PdfReader({ url, initialPage, initialZoom, onView, onReady }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const { t } = useLanguage();

  useEffect(() => {
    if (!container.current) return;
    const element = container.current;
    const lifecycle = new AbortController();
    const { signal } = lifecycle;
    let destroy: (() => void) | undefined;

    async function open() {
      const pdf = await import("pdfjs-dist");
      const { EventBus, PDFLinkService, PDFViewer } = await import("pdfjs-dist/web/pdf_viewer.mjs");
      if (signal.aborted) return;
      pdf.GlobalWorkerOptions.workerSrc = assets + "build/pdf.worker.min.mjs";
      const bus = new EventBus();
      const linkService = new PDFLinkService({ eventBus: bus, externalLinkTarget: 2, externalLinkRel: "noopener noreferrer" });
      const viewer = new PDFViewer({ container: element, eventBus: bus, linkService });
      linkService.setViewer(viewer);
      const loading = pdf.getDocument({
        url, httpHeaders: apiRequestHeaders(), withCredentials: true, enableXfa: false,
        cMapUrl: assets + "cmaps/", cMapPacked: true, standardFontDataUrl: assets + "standard_fonts/",
        wasmUrl: assets + "wasm/", iccUrl: assets + "iccs/", enableHWA: false,
      });
      destroy = () => { viewer.setDocument(null); void loading.destroy().catch(() => undefined); };
      const document = await loading.promise;
      if (signal.aborted) return;
      const report = () => onView(viewer.currentPageNumber, Math.round(viewer.currentScale * 100), document.numPages);
      bus.on("pagesinit", () => {
        viewer.currentScale = initialZoom / 100;
        viewer.currentPageNumber = Math.min(initialPage, document.numPages);
        report();
        bus.on("pagechanging", report, { signal });
        bus.on("scalechanging", report, { signal });
        onReady(viewer);
        setStatus("ready");
      }, { signal, once: true });
      linkService.setDocument(document);
      viewer.setDocument(document);
    }

    void open().catch(() => { if (!signal.aborted) setStatus("error"); });
    return () => { lifecycle.abort(); destroy?.(); onReady(null); };
  }, [url, initialPage, initialZoom, onView, onReady]);

  return <div className="pdf-reader">
    {status === "loading" && <p className="reader-status pdf-reader-status" role="status">{t("正在加载文档…")}</p>}
    {status === "error" && <div className="reader-status pdf-reader-status" role="alert">
      <p>{t("无法显示 PDF 预览。")}</p>
      <a className="text-button" href={url} target="_blank" rel="noreferrer">{t("在新标签页打开 PDF")}</a>
    </div>}
    <div className="pdf-reader-scroll" ref={container} tabIndex={0} aria-label={t("PDF 页面")}>
      <div className="pdfViewer" />
    </div>
  </div>;
}
