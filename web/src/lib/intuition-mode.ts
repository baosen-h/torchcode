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
  source: "ai" | "auto";
  spark: string;
  takeaway: string;
  referenceCode: string;
  challenges: CoreLineChallenge[];
}

interface RawAiDistractor {
  code?: string;
  reason?: string;
  reason_en?: string;
}

interface RawAiCheckpoint {
  title?: string;
  title_en?: string;
  before_lines?: string[];
  after_lines?: string[];
  indent?: string;
  prefix?: string;
  answer?: string;
  suffix?: string;
  explanation?: string;
  explanation_en?: string;
  distractors?: RawAiDistractor[];
}

interface RawAiIntuition {
  analogy?: string;
  analogy_en?: string;
  takeaway?: string;
  takeaway_en?: string;
  checkpoints?: RawAiCheckpoint[];
}

const INTUITION_COMMENT_RE = /<!--\s*torchcode:intuition\s*\n([\s\S]*?)\n-->/;

const VALIDATION_LINE_RE =
  /^\s*(?:if\s+.*:\s*$|raise\s+|assert\s+|import\s+|from\s+|#|def\s+|class\s+|"""|'''|\)|\}|\]|pass\b|try:|except\b|finally:)/;

const CORE_SIGNAL_RULES: {
  id: string;
  pattern: RegExp;
  tag: string;
  explain: string;
  distractors: (expr: string) => { label: string; hint: string }[];
}[] = [
  {
    id: "checkpoint",
    pattern: /checkpoint\s*\(|use_reentrant/i,
    tag: "梯度检查点与激活重算",
    explain: "前向仅保留检查点输入、丢弃中间激活，反向传播时再按需重算，用少量计算换取显存大幅下降。",
    distractors: (expr) => [
      {
        label: expr.includes("use_reentrant=False")
          ? expr.replace("use_reentrant=False", "use_reentrant=True")
          : expr.replace(/checkpoint\(/i, "no_grad("),
        hint: "关闭梯度或误设重入模式会破坏反向重算链路，甚至让梯度全部丢失。",
      },
      {
        label: expr.replace(/torch\.utils\.checkpoint\.checkpoint|checkpoint/i, "lambda fn, *a, **kw: fn(*a)"),
        hint: "直接执行普通前向会缓存全部中间激活，完全失去省显存的意义。",
      },
    ],
  },
  {
    id: "autocast",
    pattern: /autocast\s*\(/i,
    tag: "混合精度上下文管理",
    explain: "`torch.autocast` 自动把矩阵乘送入低精度 Tensor Core 加速，同时将 LayerNorm / Softmax 保留在 FP32 稳住数值精度。",
    distractors: (expr) => [
      {
        label: expr.replace(/autocast/i, "no_grad"),
        hint: "`no_grad` 会彻底关闭梯度计算，无法用于需要反向传播的训练/微调测量。",
      },
      {
        label: expr.replace(/dtype\s*=\s*[^,)]+/i, "dtype=torch.int8"),
        hint: "`autocast` 仅支持浮点半精度（`bf16`/`fp16`），不能直接对前向使用 `int8`。",
      },
    ],
  },
  {
    id: "softmax",
    pattern: /softmax\s*\(/i,
    tag: "归一化概率权重",
    explain: "沿最后一维（key 维度）做 Softmax，把注意力分数转成和为 1 的概率权重分布。",
    distractors: (expr) => [
      {
        label: expr.includes("dim=-1") ? expr.replace("dim=-1", "dim=0") : expr.replace(/softmax\(/i, "sigmoid("),
        hint: "沿 batch 维做 softmax 或用 `sigmoid` 会破坏每个 query 对所有 key 权重和为 1 的约束。",
      },
      {
        label: expr.replace(/softmax/i, "log_softmax"),
        hint: "`log_softmax` 输出负数对数概率，直接和 $V$ 相乘会导致输出数值意义完全错误。",
      },
    ],
  },
  {
    id: "scale-rms",
    pattern: /rsqrt\s*\(|sqrt\s*\(|math\.sqrt|\*\*\s*0\.5/i,
    tag: "缩放与方差稳定",
    explain: "用 $\\frac{1}{\\sqrt{d_k}}$ 或 `rsqrt` 把点积/特征尺度稳在 $O(1)$，防止数值溢出或 Softmax 梯度饱和。",
    distractors: (expr) => [
      {
        label: expr.includes("rsqrt")
          ? expr.replace("rsqrt", "sqrt")
          : expr.includes("/")
            ? expr.replace("/", "*")
            : `${expr} * 2`,
        hint: "把倒数/除法改成乘法或 `sqrt` 会反方向放大方差，让数值爆炸或梯度消失。",
      },
      {
        label: expr.replace(/\/\s*(?:math\.)?sqrt\([^)]*\)/i, "").trim() || `${expr} + 1.0`,
        hint: "省略缩放因子时，高维方差随维度 $d$ 线性增长，极易出现极端锐化权重。",
      },
    ],
  },
  {
    id: "mask",
    pattern: /masked_fill|triu\s*\(|tril\s*\(/i,
    tag: "因果掩码与信息屏蔽",
    explain: "在 Softmax 之前把未来位置置为 $-\\infty$，保证归一化后严格不泄露未来 token。",
    distractors: (expr) => [
      {
        label: expr.includes("-inf")
          ? expr.replace(/float\(["']-inf["']\)|-float\(["']inf["']\)/i, "0.0")
          : expr.replace(/triu/i, "tril"),
        hint: "填 `0.0` 在 Softmax 后仍会分得 $e^0 = 1$ 的正权重；改用 `tril` 则会遮反方向。",
      },
      {
        label: expr.includes("diagonal=1") ? expr.replace("diagonal=1", "diagonal=0") : "scores",
        hint: "`diagonal=0` 会把主对角线（当前 token 自身）也一起遮掉，导致整行出现 `NaN`。",
      },
    ],
  },
  {
    id: "matmul",
    pattern: /matmul|einsum|@/i,
    tag: "核心张量矩阵乘",
    explain: "用矩阵乘法并行完成所有 token 或特征通道之间的线性投影与加权聚合。",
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
        hint: "加法不会产生特征维度之间的跨通道交互。",
      },
    ],
  },
  {
    id: "memory-sync",
    pattern: /cuda\.synchronize|max_memory_allocated|reset_peak_memory_stats|_record_memory_history/i,
    tag: "GPU 异步同步与显存采样",
    explain: "CUDA Kernel 默认异步入队；必须显式同步或重置峰值统计，测得的耗时与显存才真实可信。",
    distractors: (expr) => [
      {
        label: expr.includes("synchronize") ? "pass  # skip CUDA sync" : expr.replace(/max_memory_allocated/i, "memory_reserved"),
        hint: "不等待 GPU 同步只会测到 CPU 发令耗时；混淆 `reserved` 与 `allocated` 会把缓存池误算为峰值激活。",
      },
      {
        label: "torch.cuda.empty_cache()",
        hint: "`empty_cache` 仅向驱动归还空闲块，既不能替代同步计时，也会引入额外分配抖动。",
      },
    ],
  },
  {
    id: "grad-step",
    pattern: /backward\s*\(|zero_grad|optimizer\.step/i,
    tag: "反向传播与梯度更新",
    explain: "清空旧梯度并触发反向传播，才能准确计算当前步参数梯度与真实训练步耗时。",
    distractors: (expr) => [
      {
        label: expr.includes("backward") ? expr.replace("backward", "detach") : `${expr}  # skipped`,
        hint: "`detach` 会切断计算图，梯度完全不会回传到模型参数。",
      },
      {
        label: expr.includes("zero_grad") ? "pass  # keep stale grads" : "loss.item()",
        hint: "只取标量数值或跳过清零会造成梯度缺失或跨步脏累积。",
      },
    ],
  },
  {
    id: "tensor-layout",
    pattern: /torch\.cat\s*\(|transpose\s*\(|contiguous\s*\(|permute\s*\(/i,
    tag: "张量维度重排与拼接",
    explain: "正确对齐 `(B, H, S, d_k)` 等多维布局，是后续批量矩阵乘与缓存拼接成立的前提。",
    distractors: (expr) => [
      {
        label: expr.includes("dim=2")
          ? expr.replace("dim=2", "dim=1")
          : expr.includes("transpose(1, 2)")
            ? expr.replace("transpose(1, 2)", "transpose(0, 1)")
            : expr.replace(/\.contiguous\(\)/g, ""),
        hint: "操作错维度会混淆批次、头数与序列轴；漏掉 `.contiguous()` 会在 `.view()` 时报错。",
      },
      {
        label: expr.includes("cat(") ? expr.replace("cat(", "stack(") : `${expr}.flatten()`,
        hint: "`stack` 会凭空多插一维，`flatten` 则会丢失结构轴。",
      },
    ],
  },
  {
    id: "core-op",
    pattern: /cross_entropy|mse_loss|LayerNorm|silu\(|gelu\(|clamp|exp\(|sum\(|mean\(|scatter_|gather\(|topk\(|register_forward_hook/i,
    tag: "关键算子与数值计算",
    explain: "这是承载核心数学或系统行为的关键算子调用，直接决定了输出分布与数值精度。",
    distractors: (expr) => [
      {
        label: expr.includes("keepdim=True")
          ? expr.replace("keepdim=True", "keepdim=False")
          : expr.includes("mean(")
            ? expr.replace("mean(", "max(")
            : expr.includes("sum(")
              ? expr.replace("sum(", "min(")
              : `torch.zeros_like(${expr.split("(")[0].trim().split(".").pop() || "x"})`,
        hint: "改变归约方式或丢弃 `keepdim=True` 会破坏广播对齐或改变目标语义。",
      },
      {
        label: expr.includes("masked_fill")
          ? expr.replace("masked_fill", "fill_")
          : "None  # omit core op",
        hint: "忽略该核心算子或就地覆写张量会直接破坏结果。",
      },
    ],
  },
  {
    id: "py-filter-comp",
    pattern: /\[[^\]]+\bfor\b[^\]]+\bif\b[^\]]+\]|\{[^}]+\bfor\b[^}]+\bif\b[^}]+\}/,
    tag: "筛选有效元素与构造集合",
    explain: "先过滤掉空行、无效项或边界噪声，确保后续核心计算只在有效元素集合上进行。",
    distractors: (expr) => [
      {
        label: expr.replace(/\s+if\s+[^\]]+(?=\])/, ""),
        hint: "省略过滤条件会把空行或无效元素混入计算，直接破坏后续统计结果。",
      },
      {
        label: expr.includes("if ") ? expr.replace(/\bif\s+/, "if not ") : "[]",
        hint: "反转过滤条件会恰好留下不需要的噪声项、丢掉真正需要处理的数据。",
      },
    ],
  },
  {
    id: "py-aggregate",
    pattern: /\b(?:min|max|sorted|dict\.fromkeys|enumerate|zip|any|all)\s*\(/,
    tag: "核心统计与极值归约",
    explain: "对有效集合执行极值、排序或去重归约，提炼出决定全局变换的核心基准值。",
    distractors: (expr) => [
      {
        label: expr.includes("min(")
          ? expr.replace("min(", "max(")
          : expr.includes("max(")
            ? expr.replace("max(", "min(")
            : expr.includes("sorted(")
              ? expr.replace("sorted(", "list(")
              : "0",
        hint: "用错极值方向或跳过去重/排序会破坏全局一致性约束。",
      },
      {
        label: expr.includes("lstrip")
          ? expr.replace("lstrip", "strip")
          : expr.includes("for ")
            ? "0"
            : `${expr}  # skipped`,
        hint: "用 `strip()` 会误删行尾空格影响长度统计；硬编码常数则无法适配不同输入。",
      },
    ],
  },
  {
    id: "py-transform-slice",
    pattern: /\[[^\]\n]*:[^\]\n]*\]|\.(?:replace|lstrip|rstrip|strip|split|join)\s*\(/,
    tag: "切片变换与结果规整",
    explain: "利用前面算出的基准偏移或规则对每项执行统一变换，同时妥善保留空项与原有相对结构。",
    distractors: (expr) => [
      {
        label: expr.includes("if ") && expr.includes("else")
          ? expr.replace(/\s+if\s+[^]]+else\s+[^\s\]]+/, "")
          : expr.includes(":")
            ? expr.replace(/\[([^\]:]+):\]/, "[:$1]")
            : "[]",
        hint: "切片方向反了或漏掉空行/边界分支处理，会截错内容或破坏输出结构。",
      },
      {
        label: expr.includes(".lstrip(")
          ? expr.replace(".lstrip(", ".rstrip(")
          : expr.includes("replace(")
            ? expr.replace("replace(", "split(")
            : "lines",
        hint: "原样返回或用错方向的字符串方法无法完成目标变换。",
      },
    ],
  },
];

function extractFirstPythonCode(markdown: string): string {
  const cleaned = markdown.replace(INTUITION_COMMENT_RE, "");
  const match = cleaned.match(/```(?:python|py)\s*\n([\s\S]*?)```/i);
  return match ? match[1].trim() : "";
}

function stripFencedCodeKeepMarkdown(text: string): string {
  return text
    .replace(INTUITION_COMMENT_RE, "")
    .replace(/```[\s\S]*?```/g, "")
    .replace(/\r\n?/g, "\n")
    .trim();
}

function cleanPlainText(text: string): string {
  return stripFencedCodeKeepMarkdown(text)
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function extractSectionMarkdown(markdown: string, headingRegex: RegExp): string {
  const cleaned = markdown.replace(INTUITION_COMMENT_RE, "");
  const lines = cleaned.split(/\r?\n/);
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
      if (collected.join(" ").length > 380) break;
    }
  }
  return collected.join("\n\n").trim();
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

function parseEmbeddedAiIntuition(solution: string): RawAiIntuition | null {
  if (!solution) return null;
  const match = solution.match(INTUITION_COMMENT_RE);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[1]);
    return parsed && typeof parsed === "object" ? (parsed as RawAiIntuition) : null;
  } catch {
    return null;
  }
}

function pickLocalized(zh: string | undefined, en: string | undefined, locale: string): string {
  if (locale !== "zh-CN" && en && en.trim()) return en.trim();
  return (zh && zh.trim()) || (en && en.trim()) || "";
}

function buildAiChallenges(raw: RawAiIntuition, title: string, locale: string): CoreLineChallenge[] {
  const list = Array.isArray(raw.checkpoints) ? raw.checkpoints : [];
  const challenges: CoreLineChallenge[] = [];
  list.forEach((cp, idx) => {
    const answer = (cp.answer || "").trim();
    if (!answer) return;
    const conceptTag = pickLocalized(cp.title, cp.title_en, locale) || `核心直觉 #${idx + 1}`;
    const explanation =
      pickLocalized(cp.explanation, cp.explanation_en, locale) ||
      (locale === "zh-CN" ? "这是承载本题核心思想的关键表达式。" : "This line captures the core algorithmic idea.");
    const uniqueChoices: ClozeChoice[] = [{ label: answer, isCorrect: true, hint: explanation }];
    for (const d of Array.isArray(cp.distractors) ? cp.distractors : []) {
      const code = (d.code || "").trim();
      if (!code || uniqueChoices.some((c) => c.label === code)) continue;
      const reason =
        pickLocalized(d.reason, d.reason_en, locale) ||
        (locale === "zh-CN" ? "这个写法会破坏核心不变量或数值正确性。" : "This breaks the core invariant or numerical stability.");
      uniqueChoices.push({ label: code, isCorrect: false, hint: reason });
    }
    if (uniqueChoices.length < 2) return;
    const indent = cp.indent ?? "";
    const prefix = cp.prefix ?? "";
    const suffix = cp.suffix ?? "";
    challenges.push({
      id: `ai-cloze-${idx}`,
      lineNumber: idx + 1,
      beforeLines: Array.isArray(cp.before_lines) ? cp.before_lines.map(String) : [],
      afterLines: Array.isArray(cp.after_lines) ? cp.after_lines.map(String) : [],
      indent,
      prefix,
      answer,
      suffix,
      fullLine: `${indent}${prefix}${answer}${suffix}`,
      conceptTag,
      explanation,
      choices: deterministicShuffle(uniqueChoices.slice(0, 4), (idx + 1) * 37 + title.length),
    });
  });
  return challenges;
}

function splitBlankParts(line: string): { indent: string; prefix: string; answer: string; suffix: string } {
  const indentMatch = line.match(/^(\s*)/);
  const indent = indentMatch ? indentMatch[1] : "";
  const body = line.slice(indent.length);
  const eqIdx = body.indexOf(" = ");
  if (eqIdx > 0 && eqIdx < 36) {
    return { indent, prefix: body.slice(0, eqIdx + 3), answer: body.slice(eqIdx + 3).trim(), suffix: "" };
  }
  if (body.startsWith("return ")) {
    return { indent, prefix: "return ", answer: body.slice(7).trim(), suffix: "" };
  }
  if (body.startsWith("with ") && body.endsWith(":")) {
    return { indent, prefix: "with ", answer: body.slice(5, -1).trim(), suffix: ":" };
  }
  return { indent, prefix: "", answer: body, suffix: "" };
}

export function extractIntuitionPlaybook(
  title: string,
  description: string,
  solution: string,
  locale = "zh-CN",
): IntuitionPlaybook {
  const refCode = extractFirstPythonCode(solution);
  const aiRaw = parseEmbeddedAiIntuition(solution);

  // 1. Extract intuition spark & takeaway (preserving full Markdown + KaTeX math)
  const fallbackSpark =
    extractSectionMarkdown(solution, /^(?:背景与直觉|背景|核心思路|核心思路与手算推演|context\s*&\s*intuition|core\s*idea)/i) ||
    stripFencedCodeKeepMarkdown(description.split(/\n#{2,4}\s+/)[0] || "") ||
    (locale === "zh-CN"
      ? `理解「${title}」的核心机理，把注意力集中在最关键的张量与系统直觉上。`
      : `Focus on the core algorithmic and systems intuition behind ${title}.`);

  const takeawayMatch = solution.replace(INTUITION_COMMENT_RE, "").match(/\*\*(?:一句话记住|Key Takeaway)\*\*[：:]\s*(.+)/i);
  const fallbackTakeaway = takeawayMatch ? takeawayMatch[1].trim() : "";

  if (aiRaw) {
    const aiChallenges = buildAiChallenges(aiRaw, title, locale);
    const aiSpark = pickLocalized(aiRaw.analogy, aiRaw.analogy_en, locale) || fallbackSpark;
    const aiTakeaway = pickLocalized(aiRaw.takeaway, aiRaw.takeaway_en, locale) || fallbackTakeaway;
    if (aiChallenges.length > 0) {
      return {
        source: "ai",
        spark: aiSpark,
        takeaway: aiTakeaway,
        referenceCode: refCode,
        challenges: aiChallenges,
      };
    }
  }

  // 2. Complete, connected logic-chain extraction (no arbitrary item cap, skips early-exit guards)
  const challenges: CoreLineChallenge[] = [];
  if (refCode) {
    const rawLines = refCode.split(/\r?\n/);

    const isEarlyExitGuardReturn = (idx: number): boolean => {
      const trimmed = rawLines[idx].trim();
      if (!trimmed.startsWith("return ")) return false;
      const curIndent = rawLines[idx].match(/^\s*/)?.[0].length ?? 0;
      for (let prev = idx - 1; prev >= Math.max(0, idx - 2); prev -= 1) {
        const pLine = rawLines[prev];
        const pTrim = pLine.trim();
        if (!pTrim) continue;
        const pIndent = pLine.match(/^\s*/)?.[0].length ?? 0;
        if (pIndent < curIndent && /^if\s+(?:not\s+|len\(|.*==\s*0|.*<=\s*[01]\b|.*is\s+None)/.test(pTrim)) {
          return true;
        }
        break;
      }
      return false;
    };

    const scored: { idx: number; score: number; rule: (typeof CORE_SIGNAL_RULES)[number] }[] = [];
    for (let i = 0; i < rawLines.length; i += 1) {
      const line = rawLines[i];
      const trimmed = line.trim();
      if (!trimmed || trimmed.length < 10 || trimmed.length > 140) continue;
      if (VALIDATION_LINE_RE.test(line)) continue;
      if (isEarlyExitGuardReturn(i)) continue;
      if (/ValueError|TypeError|RuntimeError|isinstance|bool\)/.test(trimmed)) continue;
      for (let rIdx = 0; rIdx < CORE_SIGNAL_RULES.length; rIdx += 1) {
        const rule = CORE_SIGNAL_RULES[rIdx];
        if (rule.pattern.test(trimmed)) {
          const bonus = /=|return\s+|with\s+/.test(trimmed) ? 10 : 0;
          scored.push({ idx: i, score: (CORE_SIGNAL_RULES.length - rIdx) * 10 + bonus, rule });
          break;
        }
      }
    }

    // Walk through ALL distinct core concepts in source order (no arbitrary 1-item or 3-item cap!)
    const sortedCands = [...scored].sort((a, b) => b.score - a.score);
    const picked: typeof scored = [];
    const seenRules = new Set<string>();
    for (const cand of sortedCands) {
      if (seenRules.has(cand.rule.id)) continue;
      seenRules.add(cand.rule.id);
      picked.push(cand);
    }
    picked.sort((a, b) => a.idx - b.idx);

    // Fallback for tiny single-return functions (skipping early-exit guards, preferring the final core return)
    if (picked.length === 0) {
      let retIdx = -1;
      for (let i = rawLines.length - 1; i >= 0; i -= 1) {
        if (/^\s*return\s+\S+/.test(rawLines[i]) && rawLines[i].trim().length <= 120 && !isEarlyExitGuardReturn(i)) {
          retIdx = i;
          break;
        }
      }
      if (retIdx >= 0) {
        const line = rawLines[retIdx];
        const parts = splitBlankParts(line);
        const choices: ClozeChoice[] = [
          {
            label: parts.answer,
            isCorrect: true,
            hint: locale === "zh-CN" ? "直接返回核心计算表达式即可满足全部行为契约。" : "Returning this expression satisfies the core contract.",
          },
          {
            label: "None",
            isCorrect: false,
            hint: locale === "zh-CN" ? "返回 `None` 或仅 `print` 会导致返回值断言失败。" : "Returning `None` fails return-value assertions.",
          },
        ];
        challenges.push({
          id: `cloze-${retIdx}`,
          lineNumber: retIdx + 1,
          beforeLines: rawLines.slice(Math.max(0, retIdx - 2), retIdx),
          afterLines: rawLines.slice(retIdx + 1, Math.min(rawLines.length, retIdx + 3)),
          ...parts,
          fullLine: line,
          conceptTag: "核心返回表达式",
          explanation: choices[0].hint,
          choices: deterministicShuffle(choices, retIdx * 29 + title.length),
        });
      }
    }

    for (const item of picked) {
      const line = rawLines[item.idx];
      const parts = splitBlankParts(line);
      const rawDistractors = item.rule
        .distractors(parts.answer)
        .filter((d) => d.label.trim() && d.label.trim() !== parts.answer.trim());
      const uniqueChoices: ClozeChoice[] = [{ label: parts.answer, isCorrect: true, hint: item.rule.explain }];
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
        ...parts,
        fullLine: line,
        conceptTag: item.rule.tag,
        explanation: item.rule.explain,
        choices: deterministicShuffle(uniqueChoices.slice(0, 3), item.idx * 31 + title.length),
      });
    }
  }

  return {
    source: "auto",
    spark: aiRaw ? pickLocalized(aiRaw.analogy, aiRaw.analogy_en, locale) || fallbackSpark : fallbackSpark,
    takeaway: aiRaw ? pickLocalized(aiRaw.takeaway, aiRaw.takeaway_en, locale) || fallbackTakeaway : fallbackTakeaway,
    referenceCode: refCode,
    challenges,
  };
}

export function buildFunAnalogyPrompt(
  title: string,
  description: string,
  locale: "zh-CN" | "en" = "zh-CN",
): string {
  const shortDesc = cleanPlainText(description).slice(0, 1200);
  if (locale === "en") {
    return [
      `# 1-Minute Intuitive Breakdown: ${title}`,
      "",
      "I want to grasp the core ML/systems intuition effortlessly first — **please skip boilerplate validation, error handling, and long code dumps**. Explain it in 3 crisp steps:",
      "1. **One real-world analogy**: Map the core idea to an everyday scenario in one sentence.",
      "2. **3-step dataflow intuition**: What goes in -> what key transformation happens -> why this design is faster, leaner, or more stable.",
      "3. **The #1 counter-intuitive trap**: If an AI agent writes this for me later, which single line of logic should I scrutinize most carefully as a reviewer?",
      "",
      "---",
      "Problem summary:",
      shortDesc,
    ].join("\n");
  }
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
