"use client";

import { useEffect, useState } from "react";
import { Check, Code2, Type } from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import { playSfx } from "@/lib/sound-engine";
import {
  CODE_FONT_STACKS,
  ensureExpressiveCjkFontsLoaded,
  UI_FONT_STACKS,
  type CodeFontId,
  type UiFontId,
} from "@/lib/visual-assets";
import { VisualCategoryPager } from "./visual-category-pager";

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
  previewStyle?: React.CSSProperties;
};

const FONT_CATALOG: FontSpecimen[] = [
  /* 9 UI Fonts (3x3 balanced grid: Engineering + Editorial + Cute Rounded + Cartoon Anime + Handwritten + Retro Pixel!) */
  {
    id: "inter",
    role: "ui",
    name: "Inter",
    zhTag: "默认工程无衬线",
    enTag: "Default UI Sans",
    source: "Google Fonts · OFL 1.1",
    summaryZh: "Linear 与 Vercel 御用工程字族，数字等宽清晰、长文与高密度表格扫描极稳。",
    summaryEn: "Neutral high-legibility neo-grotesque crafted for developer tools and dense tables.",
    sampleTitle: "Tensor Attention & PyTorch",
    sampleBody: "从论文公式与算子推导到 WSL2 GPU 端到端实验，0123456789 清晰锐利。",
    fontFamily: UI_FONT_STACKS.inter,
  },
  {
    id: "plus-jakarta",
    role: "ui",
    name: "Plus Jakarta Sans",
    zhTag: "几何现代产品感",
    enTag: "Geometric Modern",
    source: "Fontsource WOFF2 · 本地离线",
    summaryZh: "柔和优雅的几何比例，兼具设计感与易读性，适合现代工作台与卡片标题。",
    summaryEn: "Crisp geometric proportions with approachable warmth for polished product surfaces.",
    sampleTitle: "Design Systems & Craft",
    sampleBody: "几何字形干净利落，中英混排节奏均衡，打造轻快现代感工作台。",
    fontFamily: UI_FONT_STACKS["plus-jakarta"],
  },
  {
    id: "space-grotesk",
    role: "ui",
    name: "Space Grotesk",
    zhTag: "先锋赛博科技感",
    enTag: "Cyber Tech Display",
    source: "Fontsource WOFF2 · 本地离线",
    summaryZh: "极具辨识度的硬核科技几何转折，搭配暗哑主题与机甲赛博壁纸张力拉满。",
    summaryEn: "Distinctive technical geometry that pairs boldly with dark cyber & mecha aesthetics.",
    sampleTitle: "CUDA Kernels · FlashAttn",
    sampleBody: "硬核数字与锐利标题结构，为系统工程和 AI 实验平台注入先锋气质。",
    fontFamily: UI_FONT_STACKS["space-grotesk"],
  },
  {
    id: "fredoka",
    role: "ui",
    name: "Fredoka + 站酷快乐体",
    zhTag: "软萌泡泡圆体",
    enTag: "Soft & Rounded Cute",
    source: "OFL WOFF2 + 中英圆润双字库",
    summaryZh: "英文 Fredoka 搭配中文站酷快乐体，圆嘟嘟软萌有活力，和动漫壁纸绝配！",
    summaryEn: "Playful rounded Fredoka paired with ZCOOL KuaiLe — super cute and cheerful in both EN & ZH.",
    sampleTitle: "Cute Bubble · 软萌泡泡圆体",
    sampleBody: "今天也要开开心心写 PyTorch 算子！圆润可爱的字形让刷题轻松解压。",
    fontFamily: UI_FONT_STACKS.fredoka,
  },
  {
    id: "comic-neue",
    role: "ui",
    name: "Comic Neue + 圆润动漫体",
    zhTag: "元气动漫漫画体",
    enTag: "Cartoon & Anime",
    source: "OFL WOFF2 + 1:1 宽体动漫字库",
    summaryZh: "轻快漫画英文搭配标准 1:1 方形宽度的圆润动漫汉字（已替换偏瘦窄的站酷黄油体），清晰舒展不挤压。",
    summaryEn: "Lively comic lettering paired with full 1:1 square-width rounded anime CJK — crisp, wide, never condensed.",
    sampleTitle: "Anime Spark! · 元气二次元",
    sampleBody: "欢迎来到 TorchCode 冒险工坊！每一道算子题都是一场热血升级之旅。",
    fontFamily: UI_FONT_STACKS["comic-neue"],
    previewStyle: { letterSpacing: "0.015em" },
  },
  {
    id: "caveat",
    role: "ui",
    name: "Caveat + 马善政手写体",
    zhTag: "手绘涂鸦毛笔体",
    enTag: "Handwritten & Doodle",
    source: "OFL WOFF2 + 中文手写字库",
    summaryZh: "随性自然的英文手写笔迹配中文马善政毛笔行楷，笔记、许愿池与卡片充满人情味。",
    summaryEn: "Expressive handwritten Caveat paired with Ma Shan Zheng brush script for warm personal charm.",
    sampleTitle: "Sketch Notes · 随手涂鸦笔记",
    sampleBody: "随手记下灵光一闪的想法与推导草稿，中英文手写笔锋一眼与众不同。",
    fontFamily: UI_FONT_STACKS.caveat,
    previewStyle: { fontSize: "15.5px" },
  },
  {
    id: "silkscreen",
    role: "ui",
    name: "Silkscreen + DotGothic16",
    zhTag: "复古像素游戏体",
    enTag: "8-Bit Retro Pixel",
    source: "OFL WOFF2 + 中日英点阵像素",
    summaryZh: "纯正 8-Bit 复古掌机像素点阵，中英文同时像素化，瞬间把工作台变成像素 RPG！",
    summaryEn: "Authentic 8-bit arcade pixel typography supporting both Latin and CJK glyphs.",
    sampleTitle: "LEVEL UP! · 像素冒险开始",
    sampleBody: "恭喜通过全部测试！获得 +100 经验值，解锁新的 GPU 实战关卡。",
    fontFamily: UI_FONT_STACKS.silkscreen,
    previewStyle: { letterSpacing: "0.02em" },
  },
  {
    id: "outfit",
    role: "ui",
    name: "Outfit + 龙藏诗意手写体",
    zhTag: "轻盈诗意手写",
    enTag: "Airy Poetic Script",
    source: "OFL WOFF2 + 龙藏体字库",
    summaryZh: "干净圆融的英文 Outfit 配飘逸灵动的中文龙藏草书，文艺清雅、独具辨识度。",
    summaryEn: "Clean Outfit paired with flowing Long Cang Chinese calligraphy for breezy poetic character.",
    sampleTitle: "Starlit Dream · 星海诗意漫游",
    sampleBody: "星河映窗，笔意轻扬，让每一次翻阅论文与题解都像打开一本温柔手账。",
    fontFamily: UI_FONT_STACKS.outfit,
    previewStyle: { fontSize: "15.5px" },
  },
  {
    id: "newsreader",
    role: "ui",
    name: "Newsreader + 站酷小薇体",
    zhTag: "学术书卷衬线体",
    enTag: "Editorial Book Serif",
    source: "OFL WOFF2 + 站酷小薇衬线",
    summaryZh: "光学衬线 Newsreader 配雅致中文站酷小薇体，读论文与深度题解宛如精装刊物。",
    summaryEn: "Optical editorial serif paired with refined ZCOOL XiaoWei for book-like paper reading.",
    sampleTitle: "Scaling Laws · 精装书卷气韵",
    sampleBody: "富有书卷气质的中英衬线笔触，让长文精读与系统推导充满安静的沉浸感。",
    fontFamily: UI_FONT_STACKS.newsreader,
  },

  /* 6 Code & Terminal Fonts (3x2 balanced grid: Engineering + Playful Cursive + Retro Arcade CRT + Sci-Fi!) */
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
    summaryZh: "经典开源编程字体，支持丰富运算符连字（->、!=、<=），写 PyTorch 与 Python 极其顺眼。",
    summaryEn: "Beloved developer monospace with crisp programming ligatures for Python & PyTorch.",
    sampleTitle: "loss = F.cross_entropy(logits.view(-1, V), targets.view(-1))",
    sampleBody: "=> !== <= >= -> |> :: lambda x: x ** 2 + 1e-6",
    fontFamily: CODE_FONT_STACKS["fira-code"],
  },
  {
    id: "ibm-plex",
    role: "code",
    name: "IBM Plex Mono",
    zhTag: "工业精密等宽体",
    enTag: "Precision Industrial",
    source: "Fontsource WOFF2 · 本地离线",
    summaryZh: "IBM 开源工程字族，线条克制严谨，终端日志、指标数字与内存地址清晰利落。",
    summaryEn: "Engineered monospace with crisp industrial clarity for terminals and telemetry.",
    sampleTitle: "[env] cuda=True | gpu=RTX 3060 | step=100 | loss=1.428",
    sampleBody: "0x7ffd8a2c  6144 MiB  P75=142.3 ms  integrity=ok",
    fontFamily: CODE_FONT_STACKS["ibm-plex"],
  },
  {
    id: "victor-mono",
    role: "code",
    name: "Victor Mono",
    zhTag: "优雅手写斜体",
    enTag: "Playful Cursive Mono",
    source: "Fontsource WOFF2 · 本地离线",
    summaryZh: "修长俏皮的现代编程字族，自带手写连笔斜体注释，给枯燥代码添一点轻盈浪漫。",
    summaryEn: "Sleek programming monospace with charming cursive italics that bring playful flair to code.",
    sampleTitle: "# Magical attention kernel ✨  def forward(self, x):",
    sampleBody: "return F.scaled_dot_product_attention(q, k, v)  # italic charm",
    fontFamily: CODE_FONT_STACKS["victor-mono"],
    previewStyle: { fontStyle: "italic" },
  },
  {
    id: "vt323",
    role: "code",
    name: "VT323 + DotGothic16",
    zhTag: "复古像素终端",
    enTag: "Retro Arcade CRT",
    source: "Fontsource WOFF2 · 像素终端",
    summaryZh: "经典 80 年代老式 CRT 像素终端字体，搭配点阵汉字，把终端输出玩成复古街机！",
    summaryEn: "Classic retro CRT terminal pixel font with CJK pixel support — pure arcade nostalgia.",
    sampleTitle: "READY> RUN TORCH_BENCH.PY --GPU RTX3060 [OK!]",
    sampleBody: "PASS 12/12 TESTS · 像素终端运行成功 · SCORE: 9999",
    fontFamily: CODE_FONT_STACKS.vt323,
    previewStyle: { fontSize: "16px", letterSpacing: "0.03em" },
  },
  {
    id: "space-mono",
    role: "code",
    name: "Space Mono",
    zhTag: "复古科幻漫画",
    enTag: "Retro Sci-Fi Mono",
    source: "Fontsource WOFF2 · 本地离线",
    summaryZh: "带有 60 年代复古科幻杂志与动漫机甲 HUD 味道的趣致等宽字体，趣味与清晰兼得。",
    summaryEn: "Quirky retro-futuristic monospace inspired by classic sci-fi comics and mecha HUDs.",
    sampleTitle: "GUNDAM_OS // TENSOR_CORE_SYNC [100.0%]",
    sampleBody: "tensor([[0.91, 0.09], [0.12, 0.88]], device='cuda:0')",
    fontFamily: CODE_FONT_STACKS["space-mono"],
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
  const [fontTab, setFontTab] = useState<"ui" | "code">("ui");

  useEffect(() => {
    ensureExpressiveCjkFontsLoaded();
  }, []);

  const uiFonts = FONT_CATALOG.filter((f) => f.role === "ui");
  const codeFonts = FONT_CATALOG.filter((f) => f.role === "code");
  const fontCategories = [
    { id: "ui" as const, label: zh ? `全站界面字体 (${uiFonts.length})` : `UI Typefaces (${uiFonts.length})` },
    { id: "code" as const, label: zh ? `代码等宽字体 (${codeFonts.length})` : `Code Monospace (${codeFonts.length})` },
  ];

  return (
    <section className="visual-fonts-section" aria-label={t("字体资产库")}>
      <div className="visual-filter-bar" role="tablist" aria-label={t("字体分类")}>
        {fontCategories.map((cat) => (
          <button
            key={cat.id}
            type="button"
            role="tab"
            aria-selected={fontTab === cat.id}
            className={`visual-filter-pill${fontTab === cat.id ? " is-active" : ""}`}
            onClick={() => {
              playSfx("tick");
              setFontTab(cat.id);
            }}
          >
            {cat.label}
          </button>
        ))}
      </div>

      {fontTab === "ui" ? (
        <>
          <div className="visual-subsection-head">
            <h2>
              <Type size={16} />
              {zh ? `全站界面与阅读字体 (${uiFonts.length})` : `UI & Reading Typefaces (${uiFonts.length})`}
            </h2>
            <span>{t("已为所有中文艺术字启用 1:1 宽幅配对与光学字距补偿，消除偏窄挤压感")}</span>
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
                    <p className="visual-font-specimen-body" style={font.previewStyle}>
                      {font.sampleBody}
                    </p>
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
        </>
      ) : (
        <>
          <div className="visual-subsection-head">
            <h2>
              <Code2 size={16} />
              {zh ? `代码编辑器与终端等宽字体 (${codeFonts.length})` : `Code & Terminal Fonts (${codeFonts.length})`}
            </h2>
            <span>{t("涵盖工程精密、优雅手写斜体、复古 CRT 像素终端与科幻漫画风")}</span>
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
                    <div className="visual-font-specimen-code" style={font.previewStyle}>
                      {font.sampleTitle}
                    </div>
                    <div className="visual-font-specimen-code muted" style={font.previewStyle}>
                      {font.sampleBody}
                    </div>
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
        </>
      )}

      <VisualCategoryPager
        categories={fontCategories}
        activeId={fontTab}
        onChange={setFontTab}
        label={zh ? "字体分类底部分页" : "Font category switcher"}
      />
    </section>
  );
}
