"use client";

export const INTUITION_STORAGE_KEY = "torchcode_intuition_mastered_v1";
export const INTUITION_EVENT = "torchcode:intuition-mastered";

export function loadIntuitionMastered(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(INTUITION_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

export function toggleIntuitionMastered(taskId: string, nextValue?: boolean): Set<string> {
  const current = loadIntuitionMastered();
  const shouldSet = nextValue !== undefined ? nextValue : !current.has(taskId);
  if (shouldSet) current.add(taskId);
  else current.delete(taskId);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(INTUITION_STORAGE_KEY, JSON.stringify([...current]));
      window.dispatchEvent(new CustomEvent(INTUITION_EVENT, { detail: { taskId, mastered: shouldSet } }));
    } catch {
      /* ignore storage errors */
    }
  }
  return current;
}

export interface ClozeChoice {
  label: string;
  isCorrect: boolean;
  hint: string;
}

export interface CoreLineChallenge {
  id: string;
  lineNumber: number;
  beforeLines: string[];
  afterLines: string[];
  indent: string;
  prefix: string;
  answer: string;
  suffix: string;
  fullLine: string;
  conceptTag: string;
  explanation: string;
  choices: ClozeChoice[];
}

export interface IntuitionPlaybook {
  spark: string;
  takeaway: string;
  referenceCode: string;
  challenges: CoreLineChallenge[];
}

const VALIDATION_LINE_RE =
  /^\s*(?:if\s+.*:\s*$|raise\s+|assert\s+|import\s+|from\s+|#|def\s+|class\s+|"""|'''|\)|\}|\]|pass\b|try:|except\b|finally:)/;

const CORE_SIGNAL_RULES: {
  pattern: RegExp;
  tag: string;
  explain: string;
  distractors: (expr: string) => { label: string; hint: string }[];
}[] = [
  {
    pattern: /softmax\s*\(/i,
    tag: "归一化概率权重",
    explain: "沿最后一维（key 维度）做 Softmax，把注意力分数转成和为 1 的权重分布。",
    distractors: (expr) => [
      {
        label: expr.includes("dim=-1") ? expr.replace("dim=-1", "dim=0") : expr.replace(/softmax\(/i, "sigmoid("),
        hint: "沿 batch 维做 softmax 或用 sigmoid 会破坏每个 query 对所有 key 的概率和为 1。",
      },
      {
        label: expr.replace(/softmax/i, "log_softmax"),
        hint: "log_softmax 输出负数对数概率，直接和 V 相乘会导致输出数值意义完全错误。",
      },
    ],
  },
  {
    pattern: /sqrt\s*\(|math\.sqrt|\*\*\s*0\.5/i,
    tag: "缩放点积防梯度饱和",
    explain: "除以 √d_k 控制点积方差稳定在 O(1)，避免 Softmax 进入梯度接近 0 的饱和区。",
    distractors: (expr) => [
      {
        label: expr.includes("/") ? expr.replace("/", "*") : `${expr} * 2`,
        hint: "乘以缩放因子反而会放大方差，让 Softmax 迅速饱和、梯度消失。",
      },
      {
        label: expr.replace(/\/\s*(?:math\.)?sqrt\([^)]*\)/i, "").trim() || `${expr} + 1.0`,
        hint: "不除以 √d_k 时，高维点积方差随 d_k 线性增长，容易产生极端锐化权重。",
      },
    ],
  },
  {
    pattern: /autocast\s*\(/i,
    tag: "混合精度上下文管理",
    explain: "torch.autocast 自动为矩阵乘启用低精度加速，同时将 LayerNorm/Softmax 等保持在 FP32 稳住数值精度。",
    distractors: (expr) => [
      {
        label: expr.replace(/autocast/i, "no_grad"),
        hint: "no_grad 会关闭梯度计算，无法用于需要反向传播的训练/微调测量。",
      },
      {
        label: expr.replace(/dtype\s*=\s*[^,)]+/i, "dtype=torch.int8"),
        hint: "autocast 仅支持浮点半精度（bf16/fp16），不能直接对前向使用 int8。",
      },
    ],
  },
  {
    pattern: /matmul|einsum|@/i,
    tag: "核心张量矩阵乘",
    explain: "用矩阵乘法并行完成所有 token/特征维度的线性映射或注意力加权聚合。",
    distractors: (expr) => [
      {
        label: expr.includes("transpose(-2, -1)")
          ? expr.replace("transpose(-2, -1)", "transpose(0, 1)")
          : expr.includes("@")
            ? expr.replace("@", "*")
            : expr.replace(/matmul|einsum/i, "mul"),
        hint: "逐元素相乘或转置错维度无法完成内积聚合，还会直接触发形状不匹配。",
      },
      {
        label: expr.includes("@") ? expr.replace("@", "+") : `${expr} * 0.0`,
        hint: "加法不会产生特征通道之间的交互混合。",
      },
    ],
  },
  {
    pattern: /backward\s*\(|grad|zero_grad/i,
    tag: "反向传播与梯度流",
    explain: "正确清空旧梯度并触发反向传播，才能准确计算当前步参数梯度与真实反向耗时。",
    distractors: (expr) => [
      {
        label: expr.includes("backward") ? expr.replace("backward", "detach") : `${expr}  # skipped`,
        hint: "detach 会切断计算图，梯度不会回传到参数。",
      },
      {
        label: expr.includes("zero_grad") ? "pass  # keep stale grads" : "loss.item()",
        hint: "只取标量数值或跳过清零会造成梯度缺失或跨步脏累积。",
      },
    ],
  },
  {
    pattern: /cross_entropy|mse_loss|LayerNorm|rsqrt|clamp|exp\(|sum\(|mean\(|scatter_|masked_fill|register_forward_hook/i,
    tag: "关键算子与数值计算",
    explain: "这是承载核心数学/系统行为的关键算子调用，决定了输出分布或监控数据的准确性。",
    distractors: (expr) => [
      {
        label: expr.includes("keepdim=True")
          ? expr.replace("keepdim=True", "keepdim=False")
          : expr.includes("mean(")
            ? expr.replace("mean(", "max(")
            : expr.includes("sum(")
              ? expr.replace("sum(", "min(")
              : `torch.zeros_like(${expr.split("(")[0].trim().split(".").pop() || "x"})`,
        hint: "改变归约方式或丢弃维度会破坏广播对齐或改变目标函数语义。",
      },
      {
        label: expr.includes("rsqrt")
          ? expr.replace("rsqrt", "sqrt")
          : expr.includes("masked_fill")
            ? expr.replace("masked_fill", "fill_")
            : `None  # omit core op`,
        hint: "忽略该核心算子或取反倒数会使输出量纲完全偏离预期。",
      },
    ],
  },
];

function extractFirstPythonCode(markdown: string): string {
  const match = markdown.match(/```(?:python|py)\s*\n([\s\S]*?)```/i);
  return match ? match[1].trim() : "";
}

function cleanMarkdownInline(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function extractSectionParagraph(markdown: string, headingRegex: RegExp): string {
  const lines = markdown.split(/\r?\n/);
  let capture = false;
  const collected: string[] = [];
  for (const line of lines) {
    const heading = line.match(/^#{2,4}\s+(.+)/);
    if (heading) {
      if (capture) break;
      if (headingRegex.test(heading[1].trim())) {
        capture = true;
      }
      continue;
    }
    if (capture) {
      if (line.trim().startsWith("```")) break;
      if (line.trim()) collected.push(line.trim());
      if (collected.join(" ").length > 260) break;
    }
  }
  return cleanMarkdownInline(collected.join(" "));
}

function deterministicShuffle<T>(items: T[], seed: number): T[] {
  const copy = [...items];
  let s = Math.abs(seed) + 17;
  for (let i = copy.length - 1; i > 0; i -= 1) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const j = s % (i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function extractIntuitionPlaybook(
  title: string,
  description: string,
  solution: string,
): IntuitionPlaybook {
  const refCode = extractFirstPythonCode(solution);

  // 1. Extract intuition spark
  const bg =
    extractSectionParagraph(solution, /^(?:背景与直觉|背景|核心思路|核心思路与手算推演|context\s*&\s*intuition|core\s*idea)/i) ||
    cleanMarkdownInline(description.split(/\n#{2,4}\s+/)[0] || "") ||
    `理解「${title}」的核心机理，把注意力集中在最关键的张量与系统直觉上。`;

  const takeawayMatch = solution.match(/\*\*(?:一句话记住|Key Takeaway)\*\*[：:]\s*(.+)/i);
  const takeaway = takeawayMatch ? cleanMarkdownInline(takeawayMatch[1]) : "";

  // 2. Build 2-4 core-line interactive cloze challenges from reference code
  const challenges: CoreLineChallenge[] = [];
  if (refCode) {
    const rawLines = refCode.split(/\r?\n/);
    const scored: { idx: number; score: number; rule: (typeof CORE_SIGNAL_RULES)[number] }[] = [];
    for (let i = 0; i < rawLines.length; i += 1) {
      const line = rawLines[i];
      const trimmed = line.trim();
      if (!trimmed || trimmed.length < 12 || trimmed.length > 125) continue;
      if (VALIDATION_LINE_RE.test(line)) continue;
      if (/ValueError|TypeError|RuntimeError|isinstance|bool\)/.test(trimmed)) continue;
      for (let rIdx = 0; rIdx < CORE_SIGNAL_RULES.length; rIdx += 1) {
        const rule = CORE_SIGNAL_RULES[rIdx];
        if (rule.pattern.test(trimmed)) {
          // Prefer assignment or return lines for clean fill-in-the-blank
          const bonus = /=|return\s+|with\s+/.test(trimmed) ? 10 : 0;
          scored.push({ idx: i, score: (CORE_SIGNAL_RULES.length - rIdx) * 10 + bonus, rule });
          break;
        }
      }
    }

    // Pick up to 3 well-spaced lines sorted by source order
    const picked: typeof scored = [];
    for (const cand of scored.sort((a, b) => b.score - a.score)) {
      if (picked.length >= 3) break;
      if (picked.some((p) => Math.abs(p.idx - cand.idx) < 2)) continue;
      picked.push(cand);
    }
    picked.sort((a, b) => a.idx - b.idx);

    for (const item of picked) {
      const line = rawLines[item.idx];
      const indentMatch = line.match(/^(\s*)/);
      const indent = indentMatch ? indentMatch[1] : "";
      const body = line.slice(indent.length);
      const eqIdx = body.indexOf(" = ");
      let prefix = "";
      let answer = body;
      let suffix = "";
      if (eqIdx > 0 && eqIdx < 36) {
        prefix = body.slice(0, eqIdx + 3);
        answer = body.slice(eqIdx + 3).trim();
      } else if (body.startsWith("return ")) {
        prefix = "return ";
        answer = body.slice(7).trim();
      } else if (body.startsWith("with ") && body.endsWith(":")) {
        prefix = "with ";
        answer = body.slice(5, -1).trim();
        suffix = ":";
      }

      const rawDistractors = item.rule
        .distractors(answer)
        .filter((d) => d.label.trim() && d.label.trim() !== answer.trim());
      const uniqueChoices: ClozeChoice[] = [{ label: answer, isCorrect: true, hint: item.rule.explain }];
      for (const d of rawDistractors) {
        if (!uniqueChoices.some((c) => c.label === d.label)) {
          uniqueChoices.push({ label: d.label, isCorrect: false, hint: d.hint });
        }
      }
      if (uniqueChoices.length < 2) {
        uniqueChoices.push({
          label: "pass  # 跳过这一步核心变换",
          isCorrect: false,
          hint: "跳过这一行会让核心逻辑失效，输出无法满足预期。",
        });
      }

      challenges.push({
        id: `cloze-${item.idx}`,
        lineNumber: item.idx + 1,
        beforeLines: rawLines.slice(Math.max(0, item.idx - 2), item.idx),
        afterLines: rawLines.slice(item.idx + 1, Math.min(rawLines.length, item.idx + 3)),
        indent,
        prefix,
        answer,
        suffix,
        fullLine: line,
        conceptTag: item.rule.tag,
        explanation: item.rule.explain,
        choices: deterministicShuffle(uniqueChoices.slice(0, 3), item.idx * 31 + title.length),
      });
    }
  }

  return { spark: bg, takeaway, referenceCode: refCode, challenges };
}

export function buildFunAnalogyPrompt(title: string, description: string): string {
  const shortDesc = cleanMarkdownInline(description).slice(0, 1200);
  return [
    `# 用轻松有趣的方式 1 分钟讲透：${title}`,
    "",
    "我现在想先把深度学习/系统核心直觉轻松搞懂，**请不要讲繁琐的参数校验、边界报错或堆砌大段代码**，用下面 3 步给我讲透：",
    "1. **一个生活类比**：用一句话把它的核心思想映射成现实生活里立刻能懂的场景。",
    "2. **3 步数据流直觉**：输入进去 → 最核心的那一步发生了什么变化 → 为什么这样设计更快/更省显存/更稳。",
    "3. **最容易反直觉的 1 个坑**：如果我以后用 Agent 写这段代码，我作为审查者最该盯住哪 1 行逻辑？",
    "",
    "---",
    "题目摘要：",
    shortDesc,
  ].join("\n");
}
