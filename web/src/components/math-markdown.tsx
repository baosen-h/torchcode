"use client";

import ReactMarkdown from "react-markdown";
import type { ComponentProps } from "react";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";
import { rehypeSectionCards } from "@/lib/markdown-section-cards";

export default function MathMarkdown(properties: ComponentProps<typeof ReactMarkdown>) {
  return <ReactMarkdown {...properties} remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex, rehypeSectionCards]} />;
}
