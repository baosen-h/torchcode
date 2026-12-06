"""Render portable problem examples and attributed images into Markdown."""

import ast
import re
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator


EXAMPLE_MARKER = "<!-- torchcode:examples -->"
IMAGE_MARKER = "<!-- torchcode:images -->"
EXAMPLE_END = "<!-- /torchcode:examples -->"
IMAGE_END = "<!-- /torchcode:images -->"
QUALITY_RULES = r"""Match TorchCode's built-in problem style (`#06 MHA`, `#13 GPT-2 Block`, `#14 KV Cache`, `#29 Adam`) — concise, grouped by type, uniform code-first syntax, 100% logically complete.
Follow these 6 rules in both `description` (Simplified Chinese) and `description_en` (English):
1. 1-sentence goal + optional 1 formula (`$$...$$` / `$...$` only). Use uniform headings (`### Architecture`, `### Signature`, `### Requirements`, `### Components` / `### Helpers`, `### Steps` / `### Key Idea`) in both languages; include only needed sections.
2. `### Signature`: compact ```python block with inline `#` comments inside the body for input shapes and return keys.
3. `### Requirements`: ONE atomic fact per bullet (no semicolon cramming, no count cap), grouped in fixed order with uniform syntax (no filler verbs like "用.../调用.../将.../当...时"):
   (a) Declarations: `` `name`: `expr` `` / `` `var` = `expr` `` (e.g. `` `self.ln1`, `self.ln2`: `nn.LayerNorm(d_model)` ``)
   (b) Conditionals: `` `if cond`: `action` `` / `` `else`: `action` ``
   (c) Behavioral invariants: bold keyword + short spec (e.g. **causal**, **untied**)
   (d) Return keys & validation: `` `dict`: `{...}` `` and `` `if invalid` -> `ValueError` ``
4. `### Components` / `### Helpers` + `### Steps`: NEVER skip helper `nn.Module` subclasses, weight init, buffers, or edge branches. List every helper's `__init__` and `forward` first, then cover the main class `__init__`/`forward` and every entry function in `### Steps` (Validate -> Init -> Core -> Return, chaining sequential actions with `->`).
5. Optional collapsible hint(s) (`> **提示**` in ZH / `> **Hint**` in EN): 1-2 sentence dense recipe/formula.
6. `initial_code`: minimal clean imports only (no `from __future__ import annotations` or `typing` walls), `# ✏️ YOUR IMPLEMENTATION HERE`, compact stubs for main + helper classes/functions with `pass  # <short note>` (no `raise NotImplementedError`). Provide >= 2 `examples`, concise `solution` & `solution_en`, >= 3 deterministic `test_cases`, `images: []`, and two-level `categories` using `"Domain/Topic"` (reuse existing top-level domains & sub-topics from the workspace hierarchy, e.g. `["算法与数据结构/DFS"]` or `["注意力与模型结构/KV Cache"]`; never assign track tags like `"每日见闻"`)."""


class ProblemExample(BaseModel):
    model_config = ConfigDict(extra="forbid")
    input: str = Field(min_length=1, max_length=6000)
    output: str = Field(min_length=1, max_length=6000)
    explanation: str = Field(min_length=1, max_length=2000)
    explanation_en: str = Field(default="", max_length=2000)


class ProblemImage(BaseModel):
    model_config = ConfigDict(extra="forbid")
    url: str = Field(min_length=1, max_length=2000)
    alt: str = Field(min_length=1, max_length=300)
    alt_en: str = Field(default="", max_length=300)
    source_url: str = Field(default="", max_length=2000)
    credit: str = Field(default="", max_length=300)

    @field_validator("url", "source_url")
    @classmethod
    def validate_url(cls, value):
        if not value:
            return value
        parts = urlsplit(value)
        if (parts.scheme != "https" or not parts.hostname or parts.username is not None
                or any(character.isspace() or character in "<>\\" for character in value)):
            raise ValueError("图片及出处须使用有效的 HTTPS 链接")
        return value


def inline_code(text):
    longest = max((len(match[0]) for match in re.finditer(r"`+", text)), default=0)
    fence = "`" * max(1, longest + 1)
    return f"{fence} {text.replace(chr(10), ' ').replace(chr(13), '')} {fence}"


def remove_content_section(description, marker):
    section = content_section(description, marker)
    return description.replace(section, "", 1).strip() if section else description


def _find_standalone_marker(description, marker, start=0):
    match = re.search(rf"(?m)^[ \t]*{re.escape(marker)}[ \t]*$", description[start:])
    if not match:
        return -1, -1
    return start + match.start(), start + match.end()


def content_section(description, marker):
    start, marker_end = _find_standalone_marker(description, marker)
    if start < 0:
        return ""
    closing = marker.replace("<!-- ", "<!-- /")
    close_start, close_end = _find_standalone_marker(description, closing, marker_end)
    if close_start >= 0:
        return description[start:close_end]
    following = [
        position
        for token in (EXAMPLE_MARKER, IMAGE_MARKER)
        if (position := _find_standalone_marker(description, token, marker_end)[0]) >= 0
    ]
    end = min(following, default=len(description))
    return description[start:end]


def move_images_to_top(description):
    section = content_section(description, IMAGE_MARKER)
    if not section:
        return description
    body = section.removeprefix(IMAGE_MARKER).removesuffix(IMAGE_END).strip()
    body = re.sub(r"^## (?:配图|Illustrations)\s*\n", "", body).strip()
    remaining = remove_content_section(description, IMAGE_MARKER)
    return "\n\n".join((IMAGE_MARKER, body, IMAGE_END, remaining)).strip()


def extract_examples(description_zh, description_en=""):
    """Recover structured examples from rendered <!-- torchcode:examples --> blocks."""
    def parse_block(text):
        section = content_section(text or "", EXAMPLE_MARKER)
        if not section:
            return []
        body = section.removeprefix(EXAMPLE_MARKER).removesuffix(EXAMPLE_END).strip()
        chunks = re.split(r"(?m)^###\s+(?:示例|Examples?)\s+\d+\s*$", body)
        parsed = []
        for chunk in chunks:
            chunk = chunk.strip()
            if not chunk:
                continue
            inp = re.search(r"\*\*(?:输入|Input)[：:]\*\*\s*`+ ?(.+?) ?`+", chunk)
            out = re.search(r"\*\*(?:输出|Output)[：:]\*\*\s*`+ ?(.+?) ?`+", chunk)
            exp = re.search(r"\*\*(?:解释|Explanation)[：:]\*\*\s*([\s\S]+)$", chunk)
            if inp and out and exp:
                explanation = re.sub(r"(?m)^>\s?", "", exp.group(1)).strip()
                parsed.append((inp.group(1).strip(), out.group(1).strip(), explanation))
        return parsed

    zh_items = parse_block(description_zh)
    en_items = parse_block(description_en)
    results = []
    for idx, (inp, out, exp_zh) in enumerate(zh_items):
        exp_en = en_items[idx][2] if idx < len(en_items) else ""
        results.append({
            "input": inp,
            "output": out,
            "explanation": exp_zh,
            "explanation_en": exp_en,
        })
    return results


def append_examples(description, examples, *, language="zh"):
    if not examples:
        return description
    description = remove_content_section(description, EXAMPLE_MARKER)
    headings = ("示例", "输入", "输出", "解释") if language == "zh" else ("Examples", "Input", "Output", "Explanation")
    separator = "：" if language == "zh" else ":"
    sections = [description.rstrip(), EXAMPLE_MARKER]
    for number, example in enumerate(examples, 1):
        explanation = example.explanation_en if language == "en" else example.explanation
        explanation = (explanation or example.explanation).replace("\n", "\n> ")
        sections.extend([f"### {headings[0]} {number}",
            f"> **{headings[1]}{separator}** {inline_code(example.input)}  \n"
            f"> **{headings[2]}{separator}** {inline_code(example.output)}  \n"
            f"> **{headings[3]}{separator}** {explanation}"])
    sections.append(EXAMPLE_END)
    return "\n\n".join(sections).lstrip()


def markdown_label(text):
    return re.sub(r"([\\`*_[\]<>])", r"\\\1", " ".join(text.split()))


def append_images(description, images, *, language="zh"):
    if not images:
        return move_images_to_top(description)
    description = remove_content_section(description, IMAGE_MARKER)
    sections = [IMAGE_MARKER]
    for image in images:
        alt = image.alt_en if language == "en" and image.alt_en else image.alt
        sections.append(f"![{markdown_label(alt)}](<{image.url}>)")
        if image.source_url:
            label = image.credit or ("图片出处" if language == "zh" else "Image source")
            sections.append(f"[{markdown_label(label)}](<{image.source_url}>)")
        elif image.credit:
            sections.append(markdown_label(image.credit))
    sections.extend([IMAGE_END, description])
    return "\n\n".join(sections).strip()


def literal_examples(test_cases, limit=3):
    """Recover only literal call/expected pairs; never evaluate test code."""
    examples = []
    for case in test_cases:
        if not case.get("enabled", True):
            continue
        try:
            nodes = ast.parse(case["code"]).body
        except (SyntaxError, KeyError):
            continue
        for node in nodes:
            if not isinstance(node, ast.Assert):
                continue
            test = node.test
            if not (isinstance(test, ast.Compare) and len(test.ops) == 1 and isinstance(test.ops[0], ast.Eq)
                    and isinstance(test.left, ast.Call) and isinstance(test.left.func, ast.Name)):
                continue
            try:
                arguments = [repr(ast.literal_eval(argument)) for argument in test.left.args]
                arguments += [f"{keyword.arg}={ast.literal_eval(keyword.value)!r}" for keyword in test.left.keywords if keyword.arg]
                if any(keyword.arg is None for keyword in test.left.keywords):
                    continue
                output = repr(ast.literal_eval(test.comparators[0]))
            except (ValueError, TypeError, SyntaxError):
                continue
            call = f"{test.left.func.id}({', '.join(arguments)})"
            if max(len(call), len(output)) > 6000:
                continue
            if any(example.input == call for example in examples):
                continue
            examples.append(ProblemExample(input=call, output=output,
                explanation="按照题面约定，该输入应返回上面的结果。", explanation_en="Under the stated contract, this input returns the result above."))
            if len(examples) >= limit:
                return examples
    return examples


def append_published_content(description, published):
    if not description.strip():
        has_marker = _find_standalone_marker(published, EXAMPLE_MARKER)[0] >= 0 or _find_standalone_marker(published, IMAGE_MARKER)[0] >= 0
        return published if has_marker else description
    for marker, closing in ((EXAMPLE_MARKER, EXAMPLE_END), (IMAGE_MARKER, IMAGE_END)):
        if _find_standalone_marker(description, marker)[0] < 0:
            section = content_section(published, marker).strip()
            if not section:
                continue
            description = section + "\n\n" + description if marker == IMAGE_MARKER else description.rstrip() + "\n\n" + section
    return description.lstrip()


def article_images(article):
    if not article.get("image_url", "").startswith("https://"):
        return []
    return [ProblemImage(url=article["image_url"], alt=article["title"], alt_en=article.get("title_en", ""),
                         source_url=article.get("image_source") or article["url"], credit=article.get("image_credit", ""))]
