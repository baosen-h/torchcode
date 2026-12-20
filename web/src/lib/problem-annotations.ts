import type { HighlightColor } from "./documents";

export type ProblemAnnotation = {
  id: string;
  section: "problem" | "solution";
  locale: "zh-CN" | "en";
  quote: string;
  note: string;
  color: HighlightColor;
  start: number;
  end: number;
  prefix: string;
  suffix: string;
  created_at: string;
};

const EXCLUDED_TEXT =
  "button, input, textarea, script, style, .katex-mathml, [data-annotation-ignore]";

export function annotationTextNodes(root: HTMLElement): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.parentElement?.closest(EXCLUDED_TEXT))
        return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  return nodes;
}

function boundaryOffset(
  root: HTMLElement,
  nodes: Text[],
  container: Node,
  offset: number,
) {
  const boundary = document.createRange();
  boundary.setStart(container, offset);
  boundary.collapse(true);
  let position = 0;
  for (const node of nodes) {
    if (node === container) return position + offset;
    if (boundary.comparePoint(node, node.length) > 0) break;
    position += node.length;
  }
  return Math.min(position, root.textContent?.length ?? 0);
}

export function captureProblemSelection(root: HTMLElement, range: Range) {
  if (
    !root.contains(range.startContainer) ||
    !root.contains(range.endContainer)
  )
    return null;
  const nodes = annotationTextNodes(root);
  const text = nodes.map((node) => node.data).join("");
  let start = boundaryOffset(
    root,
    nodes,
    range.startContainer,
    range.startOffset,
  );
  let end = boundaryOffset(root, nodes, range.endContainer, range.endOffset);
  while (start < end && /\s/.test(text[start])) start += 1;
  while (end > start && /\s/.test(text[end - 1])) end -= 1;
  end = Math.min(end, start + 4000);
  const quote = text.slice(start, end);
  if (!quote.trim()) return null;
  return {
    start,
    end,
    quote,
    prefix: text.slice(Math.max(0, start - 40), start),
    suffix: text.slice(end, end + 40),
  };
}

export function resolveAnnotationStart(
  text: string,
  annotation: ProblemAnnotation,
): number {
  if (text.slice(annotation.start, annotation.end) === annotation.quote)
    return annotation.start;
  const candidates: number[] = [];
  let offset = text.indexOf(annotation.quote);
  while (offset >= 0) {
    candidates.push(offset);
    offset = text.indexOf(annotation.quote, offset + 1);
  }
  if (candidates.length === 1) return candidates[0];
  const anchored = candidates.filter((start) => {
    const hasContext = annotation.prefix || annotation.suffix;
    const prefixMatches = text.slice(0, start).endsWith(annotation.prefix);
    const suffixMatches = text
      .slice(start + annotation.quote.length)
      .startsWith(annotation.suffix);
    return hasContext && prefixMatches && suffixMatches;
  });
  return anchored.length === 1 ? anchored[0] : -1;
}

export function annotationRange(
  nodes: Text[],
  start: number,
  length: number,
): Range | null {
  const range = document.createRange();
  let position = 0;
  let hasStart = false;
  for (const node of nodes) {
    const end = position + node.length;
    if (!hasStart && start < end) {
      range.setStart(node, start - position);
      hasStart = true;
    }
    if (hasStart && start + length <= end) {
      range.setEnd(node, start + length - position);
      return range;
    }
    position = end;
  }
  return null;
}
