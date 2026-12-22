"use client";

import { Check, Code2, Type } from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import {
  CODE_FONT_STACKS,
  UI_FONT_STACKS,
  type CodeFontId,
  type UiFontId,
} from "@/lib/visual-assets";

type FontSpecimen = {
  id: UiFontId | CodeFontId;
  role: "ui" | "code";
  name: string;
  zhTag: string;
  enTag: string;
  source: string;
  summaryZh: string;
  summaryEn: string;
  sampleTitle: string;
  sampleBody: string;
  fontFamily: string;
};

const FONT_CATALOG: FontSpecimen[] = [
  {
    id: "inter",
    role: "ui",
    name: "Inter",
    zhTag: "默认工程无衬线",
    enTag: "Default UI Sans",
    source: "Google Fonts · OFL 1.1",
    summaryZh: "Linear 与 Vercel 御用工程字族，数字等宽清晰、长文与高密度表格扫描极稳。",
    summaryEn: "Neutral high-legibility neo-grotesque crafted for developer tools and dense tables.",
    sampleTitle: "Tensor Attention & PyTorch Systems",
    sampleBody: "从论文公式与算子推导到 WSL2 GPU 端到端实验，0123456789 清晰锐利。",
    fontFamily: UI_FONT_STACKS.inter,
  },
  {
    id: "plus-jakarta",
    role: "ui",
    name: "Plus Jakarta Sans",
    zhTag: "几何现代产品感",
    enTag: "Geometric Modern Sans",
    source: "Fontsource WOFF2 · 本地离线",
    summaryZh: "柔和优雅的几何比例，兼具设计感与易读性，适合现代工作台与卡片标题。",
    summaryEn: "Crisp geometric proportions with approachable warmth for polished product surfaces.",
    sampleTitle: "Design Systems & Visual Craft",
    sampleBody: "几何字形干净利落，中英混排节奏均衡，打造高级现代感界面。",
    fontFamily: UI_FONT_STACKS["plus-jakarta"],
  },
  {
    id: "space-grotesk",
    role: "ui",
    name: "Space Grotesk",
    zhTag: "先锋赛博科技感",
    enTag: "Tech Display Sans",
    source: "Fontsource WOFF2 · 本地离线",
    summaryZh: "极具辨识度的硬核科技几何转折，搭配暗哑主题与动漫赛博壁纸张力拉满。",
    summaryEn: "Distinctive technical geometry that pairs boldly with dark cyber aesthetics.",
    sampleTitle: "CUDA Kernels · FlashAttention v3",
    sampleBody: "硬核数字与锐利标题结构，为系统工程和 AI 实验平台注入先锋气质。",
    fontFamily: UI_FONT_STACKS["space-grotesk"],
  },
  {
    id: "outfit",
    role: "ui",
    name: "Outfit",
    zhTag: "温润圆融无衬线",
    enTag: "Clean Rounded Sans",
    source: "Fontsource WOFF2 · 本地离线",
    summaryZh: "通透圆润的现代几何无衬线体，视觉柔和减压，适合长时间沉浸学习。",
    summaryEn: "Clean, airy geometric letterforms designed for relaxed long-session reading.",
    sampleTitle: "Calm Workspace & Daily Mastery",
    sampleBody: "视觉温和通透，减少长时间阅读论文与题面时的锐利疲劳感。",
    fontFamily: UI_FONT_STACKS.outfit,
  },
  {
    id: "newsreader",
    role: "ui",
    name: "Newsreader",
    zhTag: "学术纸感衬线体",
    enTag: "Editorial Reading Serif",
    source: "Fontsource WOFF2 · 本地离线",
    summaryZh: "面向屏幕深度阅读打磨的光学衬线字体，读论文、题解和架构文档宛如精装刊物。",
    summaryEn: "Optical editorial serif tailored for long-form paper reading and deep explanations.",
    sampleTitle: "Scaling Laws for Neural Language Models",
    sampleBody: "富有书卷气质的经典衬线笔触，让深度题解与论文精读充满沉浸感。",
    fontFamily: UI_FONT_STACKS.newsreader,
  },
  {
    id: "jetbrains",
    role: "code",
    name: "JetBrains Mono",
    zhTag: "默认代码等宽体",
    enTag: "Default Code Mono",
    source: "Google Fonts · OFL 1.1",
    summaryZh: "专为代码阅读增高 x-height，符号区分度极佳，默认内置零延迟加载。",
    summaryEn: "Increased x-height and crisp symbol distinction crafted for code editors.",
    sampleTitle: "attn = F.softmax(q @ k.T / math.sqrt(d_k), dim=-1)",
    sampleBody: "0O 1lI != === => <= -> :: [torch.float16, bfloat16]",
    fontFamily: CODE_FONT_STACKS.jetbrains,
  },
  {
    id: "fira-code",
    role: "code",
    name: "Fira Code",
    zhTag: "连字极客等宽体",
    enTag: "Ligature Dev Mono",
    source: "Fontsource WOFF2 · 本地离线",
    summaryZh: "经典开源编程字体，支持丰富运算符连字（->、!=、<=），写 PyTorch 与 C++ 极其顺眼。",
    summaryEn: "Beloved developer monospace with crisp programming ligatures for Python & C++.",
    sampleTitle: "loss = F.cross_entropy(logits.view(-1, V), targets.view(-1))",
    sampleBody: "=> !== <= >= -> |> :: lambda x: x ** 2 + 1e-6",
    fontFamily: CODE_FONT_STACKS["fira-code"],
  },
  {
    id: "ibm-plex",
    role: "code",
    name: "IBM Plex Mono",
    zhTag: "工业精密等宽体",
    enTag: "Precision Industrial Mono",
    source: "Fontsource WOFF2 · 本地离线",
    summaryZh: "IBM 开源工程字族，线条克制严谨，终端日志、指标数字与内存地址清晰利落。",
    summaryEn: "Engineered monospace with crisp industrial clarity for terminals and telemetry.",
    sampleTitle: "[env] cuda=True | gpu=RTX 3060 | step=100 | loss=1.428",
    sampleBody: "0x7ffd8a2c  6144 MiB  P75=142.3 ms  integrity=ok",
    fontFamily: CODE_FONT_STACKS["ibm-plex"],
  },
];

export const TOTAL_FONT_COUNT = FONT_CATALOG.length;

export function VisualFontsCatalog({
  uiFont,
  codeFont,
  onSelectUiFont,
  onSelectCodeFont,
}: {
  uiFont: UiFontId;
  codeFont: CodeFontId;
  onSelectUiFont: (id: UiFontId) => void;
  onSelectCodeFont: (id: CodeFontId) => void;
}) {
  const { t, locale } = useLanguage();
  const zh = locale === "zh-CN";

  const uiFonts = FONT_CATALOG.filter((f) => f.role === "ui");
  const codeFonts = FONT_CATALOG.filter((f) => f.role === "code");

  return (
    <section className="visual-fonts-section" aria-label={t("字体资产库")}>
      <div className="visual-subsection-head">
        <h2>
          <Type size={16} />
          {t("全站界面与阅读字体")}
        </h2>
        <span>{t("已本地托管 WOFF2 开源字库（OFL 1.1），切换后即时应用于整站并自动保存")}</span>
      </div>
      <div className="visual-font-grid">
        {uiFonts.map((font) => {
          const active = uiFont === font.id;
          return (
            <article key={font.id} className={`visual-font-card${active ? " is-active" : ""}`}>
              <div className="visual-font-card-top">
                <div>
                  <strong>{font.name}</strong>
                  <span className="visual-font-source">{font.source}</span>
                </div>
                <span className="visual-font-tag">{zh ? font.zhTag : font.enTag}</span>
              </div>
              <div className="visual-font-specimen" style={{ fontFamily: font.fontFamily }}>
                <div className="visual-font-specimen-title">{font.sampleTitle}</div>
                <p className="visual-font-specimen-body">{font.sampleBody}</p>
              </div>
              <p className="visual-font-desc">{zh ? font.summaryZh : font.summaryEn}</p>
              <div className="visual-font-foot">
                <button
                  type="button"
                  className={`visual-equip-btn${active ? " is-active" : ""}`}
                  onClick={() => onSelectUiFont(font.id as UiFontId)}
                >
                  {active && <Check size={13} />}
                  {active ? t("当前全站字体") : t("设为全站字体")}
                </button>
              </div>
            </article>
          );
        })}
      </div>

      <div className="visual-subsection-head">
        <h2>
          <Code2 size={16} />
          {t("代码编辑器与终端等宽字体")}
        </h2>
        <span>{t("适用于代码编辑器、终端输出、指标数字与公式代码块")}</span>
      </div>
      <div className="visual-font-grid">
        {codeFonts.map((font) => {
          const active = codeFont === font.id;
          return (
            <article key={font.id} className={`visual-font-card${active ? " is-active" : ""}`}>
              <div className="visual-font-card-top">
                <div>
                  <strong>{font.name}</strong>
                  <span className="visual-font-source">{font.source}</span>
                </div>
                <span className="visual-font-tag">{zh ? font.zhTag : font.enTag}</span>
              </div>
              <div className="visual-font-specimen is-code" style={{ fontFamily: font.fontFamily }}>
                <div className="visual-font-specimen-code">{font.sampleTitle}</div>
                <div className="visual-font-specimen-code muted">{font.sampleBody}</div>
              </div>
              <p className="visual-font-desc">{zh ? font.summaryZh : font.summaryEn}</p>
              <div className="visual-font-foot">
                <button
                  type="button"
                  className={`visual-equip-btn${active ? " is-active" : ""}`}
                  onClick={() => onSelectCodeFont(font.id as CodeFontId)}
                >
                  {active && <Check size={13} />}
                  {active ? t("当前代码字体") : t("设为代码字体")}
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
