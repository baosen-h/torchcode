"use client";

import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import { Children, cloneElement, isValidElement, memo, useMemo, useState, type ReactElement, type ReactNode } from "react";
import { Check, ChevronDown, Copy } from "lucide-react";
import dynamic from "next/dynamic";
import remarkGfm from "remark-gfm";
import { formatCodeLanguage, tokenizeCode } from "@/lib/code-highlight";
import { useLanguage } from "@/lib/i18n";
import { rehypeSectionCards } from "@/lib/markdown-section-cards";

const MAX_IMAGE_URL_LENGTH = 1_500_000;
const IMAGE_DATA_URL = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const HINT_PREFIX_RE = /^\s*(提示|Hint)(?:\s*(\d+))?(?:\s*[：:.\-—]|\s|$)/i;
const LEADING_SEP_RE = /^[\s：:.\-—]+/;
const MathMarkdown = dynamic(() => import("./math-markdown"), { loading: () => <span role="status">…</span> });
const CanvasVisualizer = dynamic(
  () => import("./canvas-visualizer").then((mod) => mod.CanvasVisualizer),
  { loading: () => <div className="canvas-viz-skeleton" role="status">…</div> },
);
const AnimatedSvgDiagram = dynamic(
  () => import("./animated-svg-diagram").then((mod) => mod.AnimatedSvgDiagram),
  { ssr: false, loading: () => <div className="canvas-viz-skeleton" role="status">…</div> },
);

function nodeText(children: ReactNode): string {
  return Children.toArray(children).map((child): string => {
    if (typeof child === "string" || typeof child === "number") return String(child);
    return isValidElement<{ children?: ReactNode }>(child) ? nodeText(child.props.children) : "";
  }).join("");
}

function stripHintLabelFromNodes(nodes: ReactNode): ReactNode {
  let strippedLabel = false;
  let strippedSeparator = false;

  const walk = (input: ReactNode): ReactNode => {
    const items = Children.toArray(input);
    const output: ReactNode[] = [];

    for (const child of items) {
      if (strippedLabel && strippedSeparator) {
        output.push(child);
        continue;
      }

      if (typeof child === "string") {
        if (!strippedLabel) {
          if (!child.trim()) continue;
          const match = child.match(HINT_PREFIX_RE);
          if (match) {
            strippedLabel = true;
            const remainder = child.slice(match[0].length).replace(LEADING_SEP_RE, "");
            if (remainder) {
              strippedSeparator = true;
              output.push(remainder);
            }
            continue;
          }
          output.push(child);
          continue;
        }
        const cleaned = child.replace(LEADING_SEP_RE, "");
        if (cleaned) {
          strippedSeparator = true;
          output.push(cleaned);
        }
        continue;
      }

      if (isValidElement<{ children?: ReactNode }>(child)) {
        if (child.type === "br" && strippedLabel && !strippedSeparator) {
          strippedSeparator = true;
          continue;
        }
        const text = nodeText(child.props.children);
        if (!strippedLabel && HINT_PREFIX_RE.test(text)) {
          const innerTrimmed = text.trim();
          const match = innerTrimmed.match(HINT_PREFIX_RE);
          if (match && match[0].length === innerTrimmed.length) {
            strippedLabel = true;
            continue;
          }
          const updatedChildren = walk(child.props.children);
          if (nodeText(updatedChildren).trim() || Children.count(updatedChildren) > 0) {
            output.push(cloneElement(child as ReactElement<{ children?: ReactNode }>, undefined, updatedChildren));
          }
          continue;
        }
        if (strippedLabel && !strippedSeparator) {
          strippedSeparator = true;
        }
        output.push(child);
        continue;
      }

      output.push(child);
    }

    return output;
  };

  return walk(nodes);
}

function CodeBlockView({ code, language }: { code: string; language: string }) {
  const [copied, setCopied] = useState(false);
  const tokens = useMemo(() => tokenizeCode(code), [code]);
  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard optional */
    }
  }
  return (
    <div className="md-code-block">
      <div className="md-code-head">
        <span>{language || "Code"}</span>
        <button type="button" className="md-code-copy" aria-label="Copy code" onClick={() => void copyCode()}>
          {copied ? <Check size={13} /> : <Copy size={13} />}
        </button>
      </div>
      <pre>
        <code>
          {tokens.map((tok, i) =>
            tok.type === "plain" ? (
              tok.text
            ) : (
              <span key={i} className={`tok-${tok.type}`}>{tok.text}</span>
            ),
          )}
        </code>
      </pre>
    </div>
  );
}

function MarkdownPre({ children }: { children?: ReactNode }) {
  const child = Children.toArray(children)[0];
  if (isValidElement<{ className?: string; children?: ReactNode }>(child)) {
    const className = child.props.className || "";
    const rawCode = nodeText(child.props.children);
    const code = rawCode.trim();
    if (
      className.includes("language-viz")
      || className.includes("language-canvas-viz")
      || className.includes("language-canvas")
    ) {
      return <CanvasVisualizer source={code} />;
    }
    if (
      (className.includes("language-svg-anime") || className.includes("language-svg"))
      && code.startsWith("<svg")
    ) {
      return <AnimatedSvgDiagram source={code} />;
    }
    return <CodeBlockView code={rawCode.replace(/\n$/, "")} language={formatCodeLanguage(className)} />;
  }
  return <pre>{children}</pre>;
}

function hasNonEmptyElement(nodes: ReactNode): boolean {
  return Children.toArray(nodes).some((child) => {
    if (typeof child === "string" || typeof child === "number") return String(child).trim().length > 0;
    if (!isValidElement<{ children?: ReactNode }>(child)) return false;
    if (child.type === "img" || child.type === "hr" || child.type === "canvas" || child.type === "svg") return true;
    return hasNonEmptyElement(child.props.children);
  });
}

function HintBlock({ children }: { children?: ReactNode }) {
  const plainText = nodeText(children);
  if (!plainText.trim() && !hasNonEmptyElement(children)) return null;
  const hint = plainText.match(HINT_PREFIX_RE);
  if (!hint) return <blockquote>{children}</blockquote>;
  const cleanedBody = stripHintLabelFromNodes(children);
  const summaryLabel = hint[2] ? `${hint[1]} ${hint[2]}` : hint[1];
  return <details className="progressive-hint"><summary><ChevronDown className="progressive-hint-chevron" size={16} aria-hidden="true" />{summaryLabel}</summary><div className="progressive-hint-body">{cleanedBody}</div></details>;
}

function MarkdownImage({ src, alt }: { src?: string | Blob; alt?: string }) {
  const [failedSource, setFailedSource] = useState<string>();
  if (typeof src !== "string" || !src) return <span>{alt}</span>;
  if (failedSource === src) return <a href={src} target="_blank" rel="noreferrer">{alt || src}</a>;
  // External illustrations are optional and load independently from the statement.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt ?? ""} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailedSource(src)} />;
}

const BARE_BRACKET_LATEX_RE = /^\[([^\n]*\\(?:text|frac|sum|to|times|mathcal|mathbb|rightarrow|xrightarrow|le|ge|approx|in|cdot|sqrt|log|exp|max|min)[^\n]*)\]$/gm;

function splitMergedHints(markdown: string): string {
  const segments = markdown.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return segments
    .map((segment, idx) => {
      if (idx % 2 === 1) return segment;
      // 1. Insert a blank line before any blockquote line that starts a new 提示 2/3 or Hint 2/3
      let text = segment.replace(
        /(\n)(>\s*(?:\*{0,2})(?:提示|Hint)\s*[23](?:\*{0,2})(?:\s*[：:.\-—]|\s|$))/gi,
        "\n\n$2",
      );
      // 2. If 提示 2/3 or Hint 2/3 is merged inline AFTER content on the same `>` line, split it cleanly
      //    (never match the leading space right after `>` on a standalone `> **提示 2**：...` line!)
      text = text
        .split("\n")
        .map((line) => {
          if (!/^\s*>\s*\S/.test(line)) return line;
          if (!/(?:提示|Hint)\s*[12]/i.test(line)) return line;
          return line.replace(
            /^(\s*>\s*\S[^\n]*?)\s+((?:\*{0,2})(?:提示|Hint)\s*[23](?:\*{0,2})\s*[：:.])/gi,
            "$1\n\n> $2",
          );
        })
        .join("\n");
      // 3. Remove bare empty blockquote separator lines (`>` alone) that sit right before a hint block
      text = text.replace(/\n>\s*\n+(\s*>\s*(?:\*{0,2})(?:提示|Hint)\s*[123])/gi, "\n\n$1");
      return text;
    })
    .join("");
}

function normalizeLatexDelimiters(markdown: string): string {
  // Split around fenced code blocks and inline backtick code spans so code is never touched.
  const segments = markdown.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return segments
    .map((segment, idx) => {
      if (idx % 2 === 1) return segment;
      let text = segment;
      // Display math: \[ ... \] -> $$\n...\n$$
      text = text.replace(/\\\[([\s\S]*?)\\\]/g, (_match, expr: string) => `\n$$\n${expr.trim()}\n$$\n`);
      // Inline math: \( ... \) -> $...$
      text = text.replace(/\\\(([^\n]*?)\\\)/g, (_match, expr: string) => `$${expr.trim()}$`);
      // Bare-bracket display LaTeX lines from JSON backslash stripping: [\text{ids}...] -> $$\n...\n$$
      text = text.replace(BARE_BRACKET_LATEX_RE, (_match, expr: string) => `\n$$\n${expr.trim()}\n$$\n`);
      return text;
    })
    .join("");
}

function normalizeCjkBoldDelimiters(markdown: string): string {
  // CommonMark refuses to close `**` when preceded by CJK/fullwidth punctuation (e.g., `）`) and
  // immediately followed by a non-space CJK letter (`实现 **Top-p（核采样）**概率分布截断`).
  // Inserting a zero-width space or normalizing boundaries outside code/math lets remark parse bold cleanly.
  const segments = markdown.split(/(```[\s\S]*?```|`[^`\n]+`|\$\$[\s\S]*?\$\$|\$[^$\n]+\$)/g);
  return segments
    .map((segment, idx) => {
      if (idx % 2 === 1) return segment;
      return segment
        .replace(/\*\*([^\n*]+?[）)】」》”’！。？、：；,.!?])\*\*(?=[\u4e00-\u9fffA-Za-z0-9])/g, "**$1** ")
        .replace(/([\u4e00-\u9fffA-Za-z0-9])\*\*([（(【「《“‘][^\n*]+?)\*\*/g, "$1 **$2**");
    })
    .join("");
}

const BLOCK_LINE_START_RE = /^\s{0,3}(?:#{1,6}\s|>\s?|[-*+]\s+|\d+[.)]\s+|\||```|~~~|\$\$|<(?:div|table|ul|ol|li|pre|blockquote|hr|details|summary|section|article|header|footer|aside|nav|p|h[1-6])\b|(?:[-*_]\s*){3,}$)/i;

function preserveSoftLineBreaks(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  let fenceMarker = "";
  let inMathBlock = false;
  const output: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!inMathBlock) {
      const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
      if (fenceMatch) {
        if (!fenceMarker) {
          fenceMarker = fenceMatch[1][0];
        } else if (trimmed.startsWith(fenceMarker.repeat(3))) {
          fenceMarker = "";
        }
        output.push(line);
        continue;
      }
    }
    if (fenceMarker) {
      output.push(line);
      continue;
    }
    if (trimmed === "$$") {
      inMathBlock = !inMathBlock;
      output.push(line);
      continue;
    }
    if (inMathBlock) {
      output.push(line);
      continue;
    }

    const next = i + 1 < lines.length ? lines[i + 1] : "";
    const isNonEmpty = trimmed.length > 0;
    const nextIsNonEmpty = next.trim().length > 0;
    const alreadyHardBreak = /\s{2,}$|\\$/.test(line);
    const isSelfNonBreakable = /^\s{0,3}(?:#{1,6}\s|\||(?:[-*_]\s*){3,}$|<(?:div|table|pre|hr|details|summary)\b)/i.test(line);
    const nextStartsBlock = BLOCK_LINE_START_RE.test(next);

    if (isNonEmpty && nextIsNonEmpty && !alreadyHardBreak && !isSelfNonBreakable && !nextStartsBlock) {
      output.push(`${line}  `);
    } else {
      output.push(line);
    }
  }
  return output.join("\n");
}

const MARKDOWN_COMPONENTS = {
  img: MarkdownImage,
  blockquote: HintBlock,
  pre: MarkdownPre,
};
const REMARK_PLUGINS = [remarkGfm];

function markdownUrlTransform(
  url: string,
  key: string,
  node: { tagName?: string },
): string {
  if (key === "src" && node.tagName === "img" && url.length <= MAX_IMAGE_URL_LENGTH && IMAGE_DATA_URL.test(url)) {
    return url;
  }
  return defaultUrlTransform(url);
}

export const MarkdownContent = memo(function MarkdownContent({
  children,
  preserveHeading = false,
  preserveLineBreaks = false,
}: {
  children: string;
  preserveHeading?: boolean;
  preserveLineBreaks?: boolean;
}) {
  const { locale } = useLanguage();
  const content = useMemo(() => {
    const cleaned = children
      .replace(/^<!-- \/?torchcode:(?:examples|images) -->\r?$/gm, "")
      .replace(/\n*<!--\s*torchcode:intuition\s*\n[\s\S]*?\n-->\s*/g, "\n\n");
    const normalized = normalizeCjkBoldDelimiters(normalizeLatexDelimiters(splitMergedHints(cleaned)));
    return preserveLineBreaks ? preserveSoftLineBreaks(normalized) : normalized;
  }, [children, preserveLineBreaks]);
  const rehypePlugins = useMemo(() => [[rehypeSectionCards, { locale }] as [typeof rehypeSectionCards, { locale: string }]], [locale]);
  const Renderer = /\$|\\\(|\\\[/.test(content) ? MathMarkdown : ReactMarkdown;
  return (
    <div className={`markdown-body ${preserveHeading ? "preserve-heading" : ""}`}>
      <Renderer
        urlTransform={markdownUrlTransform}
        components={MARKDOWN_COMPONENTS}
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={rehypePlugins}
      >
        {content}
      </Renderer>
    </div>
  );
});
