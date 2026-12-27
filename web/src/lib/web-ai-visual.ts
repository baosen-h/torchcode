export type WebAiVisualStyleId =
  | "anime"
  | "concise"
  | "cute"
  | "realistic"
  | "sketch"
  | "cyber";

export type WebAiVisualStyle = {
  id: WebAiVisualStyleId;
  labelZh: string;
  labelEn: string;
  taglineZh: string;
  taglineEn: string;
  swatch: string;
  promptStyleZh: string;
  promptStyleEn: string;
};

export const WEB_AI_VISUAL_STYLE_KEY = "torchcode:webai_visual_style_v1";

export const WEB_AI_VISUAL_STYLES: WebAiVisualStyle[] = [
  {
    id: "anime",
    labelZh: "日系动漫",
    labelEn: "Anime",
    taglineZh: "赛璐璐插画 · 角色分镜讲原理",
    taglineEn: "Cel-shaded illustration · character-led breakdown",
    swatch: "#f472b6",
    promptStyleZh:
      "日系动漫插画风（精致赛璐璐线条、明快清透配色、可加入可爱的拟人小助手/角色指向关键步骤与张量变换，画面分镜清晰、富有故事感与亲和力）",
    promptStyleEn:
      "Japanese anime cel-shaded illustration (crisp line art, vibrant palette, friendly anime guide character pointing out key steps and tensor transformations in clear visual panels)",
  },
  {
    id: "concise",
    labelZh: "极简信息图",
    labelEn: "Concise",
    taglineZh: "干净矢量 · 箭头与维度一目了然",
    taglineEn: "Clean vector infographic · crisp arrows & shapes",
    swatch: "#38bdf8",
    promptStyleZh:
      "极简现代科技信息图风（大面积干净留白、扁平矢量几何、高对比主辅色、类似 3Blue1Brown / 顶会论文 Figure 1，用清晰箭头、维度标签与色块一眼看穿数据流）",
    promptStyleEn:
      "Minimal modern technical infographic (generous whitespace, clean flat vector geometry, high-contrast color coding like 3Blue1Brown or top ML paper Figure 1, crisp arrows and tensor shape callouts)",
  },
  {
    id: "cute",
    labelZh: "软萌手绘",
    labelEn: "Cute",
    taglineZh: "治愈系 Q 版 · 积木/萌宠消解畏难感",
    taglineEn: "Cozy kawaii doodle · playful metaphors",
    swatch: "#fbbf24",
    promptStyleZh:
      "软萌治愈系手账 Q 版画风（圆润手绘线条、柔和马卡龙暖色、便签贴纸感，把抽象矩阵/指针/内存块画成软萌小积木或小动物，轻松好玩、零学习压力）",
    promptStyleEn:
      "Cozy kawaii hand-drawn notebook style (rounded strokes, warm pastel palette, sticky-note stickers turning abstract matrices/pointers into cute blocks or little mascots)",
  },
  {
    id: "realistic",
    labelZh: "写实 3D",
    labelEn: "Realistic 3D",
    taglineZh: "影棚光影 · 等轴测玻璃/物理质感",
    taglineEn: "Studio lighting · isometric glass & tactile 3D",
    swatch: "#a78bfa",
    promptStyleZh:
      "写实 3D 等轴测渲染风（影棚柔和漫反射光影、磨砂半透明玻璃与金属质感模块、真实景深与物理积木层级，让数据结构或计算图呈现立体触感）",
    promptStyleEn:
      "Photorealistic 3D isometric studio render (soft global illumination, frosted translucent glass and tactile physical blocks giving data structures and compute graphs tangible depth)",
  },
  {
    id: "sketch",
    labelZh: "白板推导",
    labelEn: "Whiteboard",
    taglineZh: "彩笔手写 · 像教授在白板前 1 对 1",
    taglineEn: "Marker whiteboard · 1-on-1 derivation feel",
    swatch: "#34d399",
    promptStyleZh:
      "教授白板/手写笔记风（干净白板或深色黑板底色，搭配红/蓝/橙荧光马克笔手写箭头、圆圈批注、关键公式高亮，像 1 对 1 坐在白板前手算推导）",
    promptStyleEn:
      "Professor whiteboard / hand-sketched derivation style (clean board background with color-coded marker arrows, circled callouts, and highlighted key formulas like a 1-on-1 walkthrough)",
  },
  {
    id: "cyber",
    labelZh: "赛博蓝图",
    labelEn: "Blueprint",
    taglineZh: "深色精密网格 · 发光数据流与硬件拓扑",
    taglineEn: "Dark engineering blueprint · glowing dataflow",
    swatch: "#fb923c",
    promptStyleZh:
      "精密工程蓝图 / 赛博暗色科技风（深炭黑细网格画布、橙青微光信号连线、GPU/显存/芯片拓扑质感，极具系统工程与底层架构美感）",
    promptStyleEn:
      "Precision dark engineering blueprint (charcoal technical grid, warm ember and cyan glowing signal paths, GPU/memory hardware topology aesthetic)",
  },
];

export function getVisualStyleById(id: string): WebAiVisualStyle {
  return WEB_AI_VISUAL_STYLES.find((s) => s.id === id) ?? WEB_AI_VISUAL_STYLES[0];
}

export function loadSavedVisualStyle(): WebAiVisualStyleId {
  if (typeof window === "undefined") return "anime";
  try {
    const saved = window.localStorage.getItem(WEB_AI_VISUAL_STYLE_KEY);
    if (saved && WEB_AI_VISUAL_STYLES.some((s) => s.id === saved)) {
      return saved as WebAiVisualStyleId;
    }
  } catch {
    /* ignore storage failures */
  }
  return "anime";
}

export function saveVisualStyle(id: WebAiVisualStyleId): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(WEB_AI_VISUAL_STYLE_KEY, id);
  } catch {
    /* ignore storage failures */
  }
}

export function buildVisualImageInstructions({
  styleId,
  customHint,
  subject,
  allowSpoiler = true,
  locale = "zh-CN",
}: {
  styleId: WebAiVisualStyleId;
  customHint?: string;
  subject: "problem" | "document" | "wish";
  allowSpoiler?: boolean;
  locale?: "zh-CN" | "en";
}): string[] {
  const style = getVisualStyleById(styleId);
  const extra = (customHint || "").trim();

  if (locale === "en") {
    const focusEn =
      subject === "wish"
        ? "turn what the Agent actually changed (before vs. after architecture, UI/data flow, and user-visible difference) into a **single, crystal-clear visual explainer illustration**"
        : subject === "document"
          ? "turn the key concepts, formula intuition, dataflow, or derivation step from this passage into a **single, crystal-clear visual explainer illustration**"
          : allowSpoiler
            ? "turn the core algorithm, tensor/data flow, state transitions, and key edge cases of this problem into a **single, crystal-clear visual explainer illustration**"
            : "turn the problem structure, input/output shapes, and intuition analogy into a **spoiler-free visual explainer illustration (no full code solution)**";
    return [
      "## 🎨 Visual Explanation Mode (Generate an Illustration + Concise Notes)",
      `1. **Generate the image directly**: Use your image generation tool to ${focusEn} (do not settle for plain text or crude ASCII art; if this chat cannot generate images directly, output a clean renderable SVG diagram plus a ready-to-paste image generation prompt).`,
      `2. **Visual Style (${style.labelEn})**: ${style.promptStyleEn}.${extra ? ` Extra visual cues: ${extra}.` : ""}`,
      "3. **Text & Accuracy Rules**:",
      "   - Keep the layout structured and scannable (16:9 landscape or clear step panels). **Use only ultra-short labels, key numbers/tensor shapes, and directional arrows** — never cram dense paragraphs inside the image.",
      "   - Stay 100% faithful to the actual changes, definitions, and logic below.",
      "4. **Follow up with 3–4 concise bullet notes** (<= 2 sentences each, bold key takeaways):",
      subject === "wish"
        ? "   - (1) Plain-English summary of what changed; (2) Decode the key technical terms shown in the diagram; (3) How I can click/verify it myself right now."
        : subject === "document"
          ? "   - (1) Core intuition illustrated; (2) Corrections or validation against my highlights/notes; (3) 2 short guiding questions to continue thinking."
          : allowSpoiler
            ? "   - (1) What each visual element represents in the algorithm; (2) Walkthrough of key steps & edge cases; (3) 1–2 quick self-check questions."
            : "   - (1) How the diagram captures inputs/outputs and constraints; (2) 1–2 common pitfalls (**without spoiling full code**); (3) 2 guiding hints to derive the solution myself.",
    ];
  }

  const focus =
    subject === "wish"
      ? "把 Agent 这次实际做的改动（改前 vs 改后架构、页面/数据流向、关键模块与用户可感知变化）画成一张**一眼秒懂的可视化图解插画**"
      : subject === "document"
        ? "把当前页的核心概念、公式直觉、关键流程或我卡住的推导步骤画成一张**一眼秒懂的教学图解插画**"
        : allowSpoiler
          ? "把本题的核心算法思想、数据/张量流向、关键状态变化与易错边界画成一张**一眼秒懂的教学图解插画**"
          : "把本题的题意结构、输入输出变化与直觉类比画成一张**不剧透完整代码的教学图解插画**";

  return [
    "## 🎨 图解模式要求（请直接调用绘图工具生成配图 + 简短配文）",
    `1. **优先直接生成图片**：请直接调用你的图像生成能力，${focus}（不要只用纯文字或粗糙 ASCII 字符画敷衍；若当前对话窗口不支持直接生图，请输出可直接渲染的高清 SVG 图解 + 一段可直接复制去生图的英文绘图提示词）。`,
    `2. **指定画风（${style.labelZh} / ${style.labelEn}）**：${style.promptStyleZh}。${extra ? `额外画面要求：${extra}。` : ""}`,
    "3. **图中文字与准确度硬标准**：",
    "   - 画面布局清晰有层次（建议 16:9 横版或清晰步骤分镜），**图中仅放极简短词标签、关键数字/流向箭头与模块名**，严禁堆砌大段密密麻麻的小字以免乱码；",
    "   - 严格忠实于下方真实改动/原题/原文逻辑，不可编造不存在的模块或错误关系。",
    "4. **配图后用 3–4 条简短清晰的要点补充讲解**（每条 ≤ 2 句，重点加粗）：",
    subject === "wish"
      ? "   - ① 用大白话总结这张图表达的改动核心；② 把图里涉及的技术名词翻成人话；③ 告诉我打开哪个页面、点哪里可以亲眼验收生效。"
      : subject === "document"
        ? "   - ① 这张图对应本页的哪条核心直觉；② 对照我的高亮/手写笔记指出对错与修正；③ 给我 2 个顺着图继续往下想的引导问题。"
        : allowSpoiler
          ? "   - ① 图中每个视觉元素分别对应算法里的什么概念；② 顺着图走一遍核心步骤与边界坑；③ 给我 1–2 个自测追问巩固记忆。"
          : "   - ① 图中如何直观表达题意与输入输出关系；② 指出最容易想错的 1–2 个坑（**不泄露完整代码答案**）；③ 给 2 个顺着图自己推导的提示问题。",
  ];
}
