"use client";

import DOMPurify from "dompurify";
import { Pause, Play } from "lucide-react";
import { useMemo, useState } from "react";
import { useLanguage } from "@/lib/i18n";

const SVG_ALLOWED_TAGS = [
  "svg", "g", "rect", "circle", "ellipse", "line", "polyline", "polygon", "path",
  "text", "tspan", "defs", "marker", "linearGradient", "radialGradient", "stop",
  "clipPath", "title", "desc", "animate", "animateTransform", "animateMotion", "mpath", "style",
];

const SVG_FORBIDDEN_TAGS = ["script", "foreignObject", "iframe", "object", "embed", "image", "use", "a"];
const SVG_FORBIDDEN_ATTRS = ["href", "xlink:href", "onload", "onerror", "onclick", "onmouseover", "onfocus"];

function sanitizeAnimatedSvg(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("<svg") || trimmed.length > 48_000) return "";
  const cleanedCss = trimmed.replace(
    /<style\b[^>]*>([\s\S]*?)<\/style>/gi,
    (_full, css: string) => {
      const safeCss = css
        .replace(/@import\b[^;]*;?/gi, "")
        .replace(/url\s*\([^)]*\)/gi, "none")
        .replace(/expression\s*\([^)]*\)/gi, "none");
      return `<style>${safeCss}</style>`;
    },
  );
  const sanitized = DOMPurify.sanitize(cleanedCss, {
    USE_PROFILES: { svg: true, svgFilters: false },
    ADD_TAGS: SVG_ALLOWED_TAGS,
    FORBID_TAGS: SVG_FORBIDDEN_TAGS,
    FORBID_ATTR: SVG_FORBIDDEN_ATTRS,
    ALLOW_DATA_ATTR: false,
  });
  return sanitized.includes("<svg") ? sanitized : "";
}

export function AnimatedSvgDiagram({ source }: { source: string }) {
  const { locale } = useLanguage();
  const zh = locale === "zh-CN";
  const [paused, setPaused] = useState(false);
  const sanitized = useMemo(() => sanitizeAnimatedSvg(source), [source]);

  if (!sanitized) return <pre><code>{source}</code></pre>;
  return (
    <figure className={`svg-anime-card ${paused ? "svg-anime-paused" : ""}`}>
      <div className="svg-anime-toolbar">
        <span>{zh ? "机制动画图解" : "Interactive mechanism diagram"}</span>
        <button
          type="button"
          className="svg-anime-toggle"
          aria-pressed={paused}
          onClick={() => setPaused((value) => !value)}
        >
          {paused ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}
          {paused ? (zh ? "继续动画" : "Play") : (zh ? "暂停动画" : "Pause")}
        </button>
      </div>
      <div
        className="svg-anime-stage"
        role="img"
        aria-label={zh ? "题目机制动画示意图" : "Animated diagram of the problem mechanism"}
        dangerouslySetInnerHTML={{ __html: sanitized }}
      />
    </figure>
  );
}
