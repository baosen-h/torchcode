/**
 * Rehype plugin that turns Markdown bullet lists inside "Toolbox" and "Contract"
 * sections into individual structured explanation cards (one block per item)
 * while preserving inline code, KaTeX math spans, and links untouched.
 */

interface HastTextNode {
  type: "text";
  value: string;
}

interface HastElementNode {
  type: "element";
  tagName: string;
  properties?: Record<string, unknown>;
  children: HastNode[];
}

interface HastRootNode {
  type: "root";
  children: HastNode[];
}

type HastNode = HastTextNode | HastElementNode | { type: string; children?: HastNode[]; value?: string };

export type SectionCardKind = "toolbox" | "contract";
export type SectionLocale = "zh-CN" | "en";

const TOOLBOX_HEADING_PATTERN = /(工具箱|toolbox|常用接口|可用函数|关键定义|definitions?\s*&?\s*apis?)/i;
const CONTRACT_HEADING_PATTERN = /(契约|任务与规则|规则与契约|任务与契约|contract|task\s*&\s*rules|rules\s*&\s*contract)/i;
const RECIPE_HEADING_PATTERN = /^(?:steps|实现步骤|实现配方|实现配方\s*[/／]\s*api\s*步骤|api\s*实现步骤|api\s*步骤|implementation\s*steps|api\s*implementation\s*steps|recipe)$/i;

interface StructuredSectionMatch {
  kind: "signature" | "requirements" | "examples" | "solution" | "code" | "pitfalls";
  title: string;
}

function matchStructuredSection(headingText: string, locale: SectionLocale): StructuredSectionMatch | null {
  const cleaned = headingText.trim();
  const zh = locale === "zh-CN";
  if (/^(?:signature|函数签名|接口签名)$/i.test(cleaned)) {
    return { kind: "signature", title: zh ? "函数签名" : "Signature" };
  }
  if (/^(?:requirements?|rules?|要求|行为要求|核心要求|规则)$/i.test(cleaned)) {
    return { kind: "requirements", title: zh ? "行为要求" : "Requirements" };
  }
  if (/^(?:architecture|架构|架构说明)$/i.test(cleaned)) {
    return { kind: "solution", title: zh ? "架构说明" : "Architecture" };
  }
  if (/^(?:components?|helpers?|核心组件|辅助函数|辅助接口)$/i.test(cleaned)) {
    return { kind: "solution", title: zh ? "核心组件" : cleaned };
  }
  if (/^(?:key\s*idea|核心思路|核心思想)$/i.test(cleaned)) {
    return { kind: "solution", title: zh ? "核心思路" : "Key Idea" };
  }
  if (/^(?:examples?|示例(?:\s*\d+)?|example\s*\d+)$/i.test(cleaned)) {
    const num = cleaned.match(/\d+/)?.[0];
    return { kind: "examples", title: zh ? (num ? `示例 ${num}` : "示例") : (num ? `Example ${num}` : "Examples") };
  }
  if (/^(?:完整代码|complete\s*code|reference\s*solution|参考代码)$/i.test(cleaned)) {
    return { kind: "code", title: zh ? "完整代码" : "Complete Code" };
  }
  if (/^(?:常见误区|易错点|common\s*pitfalls|pitfalls)$/i.test(cleaned)) {
    return { kind: "pitfalls", title: zh ? "常见误区" : "Common Pitfalls" };
  }
  if (/^(?:背景与直觉|背景|核心思路与手算推演|手算推演|复杂度分析|边界与验证|context\s*&\s*intuition|core\s*idea(?:\s*&\s*hand-worked\s*trace)?|complexity\s*analysis)$/i.test(cleaned)) {
    return { kind: "solution", title: cleaned };
  }
  return null;
}
const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4"]);
const LIST_TAGS = new Set(["ul", "ol"]);
const MAX_COLON_HEADER_LENGTH = 140;
const MAX_PLAIN_CODE_LEAD_LENGTH = 90;
const HEADER_SEPARATOR_PATTERN = /^[\s/、,，+]+$/;
const SENTENCE_END_PATTERN = /[。！？!?]|(?:\.\s)/;
const COLON_INDEX_PATTERN = /[：:]/;
const NON_TERM_FOLLOWUP_PATTERN = /^[\s]*(?:[\/、,，]|与|和|及|或|and\b|or\b)/i;
const EXAMPLE_MARKER_PATTERN = /(?:^|([。；.!?;]\s*))(例|示例|e\.g\.|example)\s*[：:]?\s*/i;

function isElement(node: HastNode | undefined): node is HastElementNode {
  return Boolean(node && node.type === "element" && typeof (node as HastElementNode).tagName === "string");
}

function isText(node: HastNode | undefined): node is HastTextNode {
  return Boolean(node && node.type === "text" && typeof (node as HastTextNode).value === "string");
}

function extractPlainText(node: HastNode): string {
  if (isText(node)) return node.value;
  if (!Array.isArray(node.children)) return "";
  return node.children.map(extractPlainText).join("");
}

export function classifySectionHeading(headingText: string): SectionCardKind | null {
  const normalized = headingText.trim();
  if (!normalized) return null;
  if (TOOLBOX_HEADING_PATTERN.test(normalized)) return "toolbox";
  if (CONTRACT_HEADING_PATTERN.test(normalized)) return "contract";
  return null;
}

function appendClassNames(element: HastElementNode, additions: string[]): void {
  const properties = element.properties ?? {};
  const existing = properties.className;
  const normalized = Array.isArray(existing)
    ? existing.map(String)
    : typeof existing === "string"
      ? existing.split(/\s+/).filter(Boolean)
      : [];
  const merged = [...new Set([...normalized, ...additions])];
  element.properties = { ...properties, className: merged };
}

function createElement(tagName: string, classNames: string[], children: HastNode[]): HastElementNode {
  return {
    type: "element",
    tagName,
    properties: { className: classNames },
    children,
  };
}

function trimLeadingEmptyNodes(nodes: HastNode[]): HastNode[] {
  let start = 0;
  while (start < nodes.length) {
    const current = nodes[start];
    if (!isText(current) || current.value.trim()) break;
    start += 1;
  }
  return nodes.slice(start);
}

function buildHeaderBadgeElements(headerNodes: HastNode[], kind: SectionCardKind): HastNode[] {
  const meaningful = headerNodes.filter((node) => !(isText(node) && !node.value.trim()));
  const codeNodes = meaningful.filter((node) => isElement(node) && node.tagName === "code");
  const isMultiCodeGroup = codeNodes.length >= 2 && meaningful.every(
    (node) => (isElement(node) && node.tagName === "code") || (isText(node) && HEADER_SEPARATOR_PATTERN.test(node.value)),
  );
  if (isMultiCodeGroup) {
    const badges: HastNode[] = [];
    for (const node of meaningful) {
      if (isElement(node) && node.tagName === "code") {
        badges.push(createElement("span", ["md-card-term", `md-${kind}-term`], [node]));
        continue;
      }
      if (isText(node)) {
        const sep = node.value.trim();
        if (sep) {
          badges.push(createElement("span", ["md-card-sep"], [{ type: "text", value: sep }]));
        }
      }
    }
    return badges;
  }
  return [createElement("span", ["md-card-term", `md-${kind}-term`], headerNodes)];
}

function findTopLevelColonSplit(cleaned: HastNode[]): { headerNodes: HastNode[]; bodyNodes: HastNode[] } | null {
  for (let index = 0; index < cleaned.length; index += 1) {
    const node = cleaned[index];
    if (!isText(node)) continue;
    const match = node.value.match(COLON_INDEX_PATTERN);
    if (!match || match.index === undefined) continue;

    const beforeColon = node.value.slice(0, match.index);
    const afterColon = node.value.slice(match.index + 1).replace(/^\s+/, "");

    const headerNodes = cleaned.slice(0, index);
    if (beforeColon.trim()) {
      headerNodes.push({ type: "text", value: beforeColon.trimEnd() });
    }
    const bodyNodes: HastNode[] = [];
    if (afterColon) {
      bodyNodes.push({ type: "text", value: afterColon });
    }
    bodyNodes.push(...cleaned.slice(index + 1));

    const headerText = headerNodes.map(extractPlainText).join("").trim();
    const bodyText = bodyNodes.map(extractPlainText).join("").trim();
    if (!headerText || !bodyText) return null;
    if (headerText.length > MAX_COLON_HEADER_LENGTH) return null;
    if (SENTENCE_END_PATTERN.test(headerText)) return null;
    return { headerNodes, bodyNodes };
  }
  return null;
}

function extractLeadTerm(nodes: HastNode[]): { termNodes: HastNode[] | null; bodyNodes: HastNode[] } {
  const cleaned = trimLeadingEmptyNodes(nodes);
  if (cleaned.length === 0) return { termNodes: null, bodyNodes: cleaned };

  const colonSplit = findTopLevelColonSplit(cleaned);
  if (colonSplit) {
    return { termNodes: colonSplit.headerNodes, bodyNodes: colonSplit.bodyNodes };
  }

  const first = cleaned[0];
  const rest = cleaned.slice(1);
  if (isElement(first) && first.tagName === "code" && rest.length > 0 && isText(rest[0])) {
    const leadLength = extractPlainText(first).trim().length;
    if (leadLength > 0 && leadLength <= MAX_PLAIN_CODE_LEAD_LENGTH && !NON_TERM_FOLLOWUP_PATTERN.test(rest[0].value)) {
      const trimmedRest = rest[0].value.replace(/^\s+/, "");
      const bodyNodes = trimmedRest ? [{ type: "text", value: trimmedRest } as HastTextNode, ...rest.slice(1)] : rest.slice(1);
      if (bodyNodes.map(extractPlainText).join("").trim()) {
        return { termNodes: [first], bodyNodes };
      }
    }
  }

  return { termNodes: null, bodyNodes: cleaned };
}

function splitExampleCallout(nodes: HastNode[]): {
  mainNodes: HastNode[];
  exampleTag: string | null;
  exampleNodes: HastNode[];
} {
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index];
    if (!isText(node)) continue;
    const match = node.value.match(EXAMPLE_MARKER_PATTERN);
    if (!match || match.index === undefined) continue;

    const punctuation = match[1] ?? "";
    const rawTag = match[2];
    const beforeEnd = match.index + punctuation.length;
    const afterStart = match.index + match[0].length;
    const beforeText = node.value.slice(0, beforeEnd).trimEnd();
    const afterText = node.value.slice(afterStart);

    const mainNodes = nodes.slice(0, index);
    if (beforeText) {
      mainNodes.push({ type: "text", value: beforeText });
    }
    const exampleNodes: HastNode[] = [];
    if (afterText) {
      exampleNodes.push({ type: "text", value: afterText });
    }
    exampleNodes.push(...nodes.slice(index + 1));

    if (mainNodes.length === 0 || exampleNodes.length === 0) {
      return { mainNodes: nodes, exampleTag: null, exampleNodes: [] };
    }
    const normalizedTag = /e\.g\.|example/i.test(rawTag) ? "e.g." : "例";
    return { mainNodes, exampleTag: normalizedTag, exampleNodes };
  }
  return { mainNodes: nodes, exampleTag: null, exampleNodes: [] };
}

function unwrapInlineChildren(listItem: HastElementNode): { inlineChildren: HastNode[]; trailingBlocks: HastNode[] } {
  const nonEmpty = listItem.children.filter((child) => !(isText(child) && !child.value.trim()));
  if (nonEmpty.length === 0) return { inlineChildren: [], trailingBlocks: [] };
  if (isElement(nonEmpty[0]) && nonEmpty[0].tagName === "p") {
    return { inlineChildren: nonEmpty[0].children, trailingBlocks: nonEmpty.slice(1) };
  }
  return { inlineChildren: listItem.children, trailingBlocks: [] };
}

function structureCardListItem(listItem: HastElementNode, kind: SectionCardKind): void {
  appendClassNames(listItem, ["md-card-item", `md-${kind}-item`]);
  const { inlineChildren, trailingBlocks } = unwrapInlineChildren(listItem);
  if (inlineChildren.length === 0) return;

  const { termNodes, bodyNodes } = extractLeadTerm(inlineChildren);
  const { mainNodes, exampleTag, exampleNodes } = kind === "toolbox"
    ? splitExampleCallout(bodyNodes)
    : { mainNodes: bodyNodes, exampleTag: null, exampleNodes: [] };

  const rebuilt: HastNode[] = [];
  if (termNodes && termNodes.length > 0) {
    rebuilt.push(createElement("div", ["md-card-header"], buildHeaderBadgeElements(termNodes, kind)));
  }
  if (mainNodes.length > 0) {
    const bodyClasses = termNodes ? ["md-card-body"] : ["md-card-body", "md-card-body-plain"];
    rebuilt.push(createElement("div", bodyClasses, mainNodes));
  }
  if (exampleTag && exampleNodes.length > 0) {
    rebuilt.push(createElement("div", ["md-card-example"], [
      createElement("span", ["md-card-example-tag"], [{ type: "text", value: exampleTag }]),
      createElement("span", ["md-card-example-content"], exampleNodes),
    ]));
  }
  rebuilt.push(...trailingBlocks);
  listItem.children = rebuilt;
}

export function transformSectionCardsTree(tree: HastRootNode, locale: SectionLocale = "zh-CN"): void {
  if (!tree || !Array.isArray(tree.children)) return;
  const zh = locale === "zh-CN";
  let activeSection: SectionCardKind | null = null;

  for (const child of tree.children) {
    if (isText(child) && !child.value.trim()) continue;
    if (!isElement(child)) {
      activeSection = null;
      continue;
    }

    if (HEADING_TAGS.has(child.tagName)) {
      activeSection = classifySectionHeading(extractPlainText(child));
      if (activeSection) {
        appendClassNames(child, ["md-section-heading", `md-section-${activeSection}`]);
      }
      continue;
    }

    if (activeSection && LIST_TAGS.has(child.tagName)) {
      appendClassNames(child, ["md-card-list", `md-${activeSection}-list`]);
      for (const item of child.children) {
        if (isElement(item) && item.tagName === "li") {
          structureCardListItem(item, activeSection);
        }
      }
      continue;
    }

    if (activeSection && child.tagName === "p") {
      // Allow a brief lead-in sentence right below the heading before the card list.
      continue;
    }

    activeSection = null;
  }

  // Wrap structured Problem & Solution sections (Signature / Requirements / API Steps / Examples / Solution blocks)
  // into crisp Scheme-1 elevated cards with strict locale-unified headings (no Chinese/English mixing).
  const wrapped: HastNode[] = [];
  for (let i = 0; i < tree.children.length; i += 1) {
    const node = tree.children[i];
    if (isElement(node) && HEADING_TAGS.has(node.tagName)) {
      const headingText = extractPlainText(node).trim();

      // 1. Collapsible API Implementation Steps scaffold
      if (RECIPE_HEADING_PATTERN.test(headingText)) {
        const bodyNodes: HastNode[] = [];
        let j = i + 1;
        while (j < tree.children.length) {
          const next = tree.children[j];
          if (isElement(next) && HEADING_TAGS.has(next.tagName)) break;
          if (isElement(next) && next.tagName === "blockquote") break;
          bodyNodes.push(next);
          j += 1;
        }
        if (bodyNodes.some((n) => isElement(n))) {
          const label = zh ? "API 实现步骤" : "API Implementation Steps";
          const hint = zh ? "可折叠脚手架" : "Collapsible Scaffold";
          wrapped.push({
            type: "element",
            tagName: "details",
            properties: { className: ["md-recipe-scaffold"], open: true },
            children: [
              {
                type: "element",
                tagName: "summary",
                properties: { className: ["md-recipe-summary"] },
                children: [
                  createElement("span", ["md-recipe-title"], [{ type: "text", value: label }]),
                  createElement("span", ["md-recipe-hint"], [{ type: "text", value: hint }]),
                ],
              },
              createElement("div", ["md-recipe-body"], bodyNodes),
            ],
          });
          i = j - 1;
          continue;
        }
      }

      // 2. Structured elevated section cards (Problem & Solution)
      const matched = matchStructuredSection(headingText, locale);
      if (matched) {
        const bodyNodes: HastNode[] = [];
        let j = i + 1;
        while (j < tree.children.length) {
          const next = tree.children[j];
          if (isElement(next) && HEADING_TAGS.has(next.tagName)) break;
          if (isElement(next) && next.tagName === "blockquote" && matched.kind !== "solution") break;
          bodyNodes.push(next);
          j += 1;
        }
        if (bodyNodes.some((n) => isElement(n))) {
          wrapped.push(
            createElement("section", ["md-structured-card", `is-${matched.kind}`], [
              createElement("div", ["md-structured-head"], [
                createElement("span", ["md-structured-title"], [{ type: "text", value: matched.title }]),
              ]),
              createElement("div", ["md-structured-body"], bodyNodes),
            ]),
          );
          i = j - 1;
          continue;
        }
      }
    }
    wrapped.push(node);
  }
  tree.children = wrapped;
}

export function rehypeSectionCards(options?: { locale?: SectionLocale }) {
  const locale = options?.locale ?? "zh-CN";
  return (tree: HastRootNode) => {
    transformSectionCardsTree(tree, locale);
  };
}
