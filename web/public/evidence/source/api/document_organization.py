"""Bilingual 2-level document metadata, shared categories, and reviewable AI suggestions."""

from hashlib import sha256
import json
import re
from typing import Annotated
from unicodedata import normalize

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator


DocumentId = Annotated[str, Field(pattern=r"^document_[a-f0-9]{32}$")]
CategoryId = Annotated[str, Field(pattern=r"^document_category_[a-f0-9]{32}$")]
DocumentTitle = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200, pattern=r"^[^\x00-\x1f\x7f]*$")]
SuggestedTitle = Annotated[DocumentTitle, Field(min_length=1)]
CategoryLabel = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60, pattern=r"^[^\x00-\x1f\x7f]+$")]
Revision = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
DOCUMENT_FIELDS = "id, name, title_zh, title_en, category_id"
CATEGORY_FIELDS = "id, name_zh, name_en, parent_id"
DOCUMENT_PREVIEW_BATCH_SIZE = 8
DOCUMENT_EXCERPT_LENGTH = 1600
DOCUMENT_SCHEMA_VERSION = "schema.documents.bilingual-organization.v1"
STALE_PREVIEW = "文档资料已变化，请重新生成建议。"
FENCED_JSON_RE = re.compile(r"```(?:json)?\s*\n(.*?)```", re.DOTALL | re.IGNORECASE)


class DocumentOrganization(BaseModel):
    model_config = ConfigDict(extra="forbid")

    parent_category_zh: CategoryLabel | None = None
    parent_category_en: CategoryLabel | None = None
    category_zh: CategoryLabel
    category_en: CategoryLabel
    title_zh: SuggestedTitle
    title_en: SuggestedTitle


class DocumentSuggestion(DocumentOrganization):
    id: DocumentId


class DocumentOrganizationChange(DocumentSuggestion):
    revision: Revision


class DocumentOrganizationApply(BaseModel):
    model_config = ConfigDict(extra="forbid")

    changes: list[DocumentOrganizationChange] = Field(min_length=1, max_length=10000)

    @model_validator(mode="after")
    def check_distinct_documents(self):
        if len({item.id for item in self.changes}) != len(self.changes):
            raise ValueError("文档建议包含重复文档。")
        return self


class DocumentCategoryCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name_zh: CategoryLabel
    name_en: CategoryLabel | None = None
    parent_id: CategoryId | None = None


def migrate_document_organization(connection):
    if not connection.execute("SELECT 1 FROM metadata WHERE key = ?", (DOCUMENT_SCHEMA_VERSION,)).fetchone():
        connection.execute("""CREATE TABLE IF NOT EXISTS document_categories (
            id TEXT PRIMARY KEY, name_zh TEXT NOT NULL, name_en TEXT NOT NULL,
            key_zh TEXT NOT NULL UNIQUE, key_en TEXT NOT NULL UNIQUE,
            parent_id TEXT REFERENCES document_categories(id) ON DELETE SET NULL
        )""")
        columns = {row["name"] for row in connection.execute("PRAGMA table_info(documents)")}
        for field in ("title_zh", "title_en"):
            if field not in columns:
                connection.execute(f"ALTER TABLE documents ADD COLUMN {field} TEXT NOT NULL DEFAULT ''")
        if "category_id" not in columns:
            connection.execute("ALTER TABLE documents ADD COLUMN category_id TEXT REFERENCES document_categories(id) ON DELETE SET NULL")
        connection.execute("CREATE INDEX IF NOT EXISTS documents_category ON documents(category_id)")
        connection.execute("CREATE INDEX IF NOT EXISTS documents_recent ON documents(created_at DESC, id)")
        connection.execute("INSERT INTO metadata (key, value) VALUES (?, '1')", (DOCUMENT_SCHEMA_VERSION,))
    cat_columns = {row["name"] for row in connection.execute("PRAGMA table_info(document_categories)")}
    if "parent_id" not in cat_columns:
        connection.execute("ALTER TABLE document_categories ADD COLUMN parent_id TEXT REFERENCES document_categories(id) ON DELETE SET NULL")


def document_categories(connection):
    return [dict(row) for row in connection.execute(
        f"SELECT {CATEGORY_FIELDS} FROM document_categories ORDER BY COALESCE(parent_id, ''), name_zh, id"
    )]


def document_revision(row):
    values = [row[field] for field in DOCUMENT_FIELDS.split(", ")]
    return sha256(json.dumps(values, ensure_ascii=False).encode()).hexdigest()


def organization_snapshot(store, identifiers):
    with store.connection() as connection:
        connection.execute("BEGIN")
        categories = document_categories(connection)
        placeholders = ",".join("?" for _ in identifiers)
        rows = connection.execute(f"SELECT {DOCUMENT_FIELDS} FROM documents WHERE id IN ({placeholders})", identifiers)
        documents = {row["id"]: {**dict(row), "revision": document_revision(row)} for row in rows}
    if len(documents) != len(identifiers):
        raise HTTPException(409, STALE_PREVIEW)
    return categories, documents


def category_key(label):
    return normalize("NFKC", " ".join(label.split())).casefold()


def canonical_suggestions(suggestions, category_pairs):
    existing = {}
    for names in category_pairs:
        for position, name in enumerate(names):
            existing.setdefault((position, category_key(name)), names)
    for suggestion in suggestions:
        labels = (suggestion.category_zh, suggestion.category_en)
        keys = [(position, category_key(value)) for position, value in enumerate(labels)]
        matches = {existing[key] for key in keys if key in existing}
        if len(matches) > 1:
            raise ValueError("conflicting category labels")
        canonical = next(iter(matches), labels)
        for position, name in enumerate(canonical):
            existing[(position, category_key(name))] = canonical
        updates = {"category_zh": canonical[0], "category_en": canonical[1]}
        if suggestion.parent_category_zh or suggestion.parent_category_en:
            p_zh = suggestion.parent_category_zh or suggestion.parent_category_en
            p_en = suggestion.parent_category_en or suggestion.parent_category_zh
            p_labels = (p_zh, p_en)
            p_keys = [(position, category_key(value)) for position, value in enumerate(p_labels)]
            p_matches = {existing[key] for key in p_keys if key in existing}
            if len(p_matches) <= 1:
                p_canonical = next(iter(p_matches), p_labels)
                for position, name in enumerate(p_canonical):
                    existing[(position, category_key(name))] = p_canonical
                updates["parent_category_zh"] = p_canonical[0]
                updates["parent_category_en"] = p_canonical[1]
        yield suggestion.model_copy(update=updates)


def ensure_document_category(connection, name_zh, name_en, *, parent_id=None):
    key_zh, key_en = map(category_key, (name_zh, name_en))
    matches = connection.execute(
        "SELECT id, parent_id FROM document_categories WHERE key_zh = ? OR key_en = ?", (key_zh, key_en)
    ).fetchall()
    if len(matches) > 1:
        raise HTTPException(409, "分类的中英文名称指向不同分类，请重新生成建议。")
    if matches:
        existing_id = matches[0]["id"]
        if parent_id and parent_id != existing_id and not matches[0]["parent_id"]:
            has_children = connection.execute(
                "SELECT 1 FROM document_categories WHERE parent_id = ? LIMIT 1", (existing_id,)
            ).fetchone()
            if not has_children:
                connection.execute("UPDATE document_categories SET parent_id = ? WHERE id = ?", (parent_id, existing_id))
        return existing_id
    identifier = "document_category_" + sha256(json.dumps([key_zh, key_en], ensure_ascii=False).encode()).hexdigest()[:32]
    connection.execute(
        "INSERT INTO document_categories (id, name_zh, name_en, key_zh, key_en, parent_id) VALUES (?, ?, ?, ?, ?, ?)",
        (identifier, name_zh, name_en, key_zh, key_en, parent_id),
    )
    return identifier


def create_document_category(store, body: DocumentCategoryCreate):
    name_zh = body.name_zh.strip()
    name_en = (body.name_en or name_zh).strip()
    with store.connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        parent_id = body.parent_id
        if parent_id:
            parent_row = connection.execute(
                "SELECT id, parent_id FROM document_categories WHERE id = ?", (parent_id,)
            ).fetchone()
            if parent_row is None:
                raise HTTPException(404, "上级文档分类不存在。")
            if parent_row["parent_id"]:
                raise HTTPException(400, "文档分类最多支持两级（一级领域 / 二级子类）。")
        category_id = ensure_document_category(connection, name_zh, name_en, parent_id=parent_id)
        row = connection.execute(f"SELECT {CATEGORY_FIELDS} FROM document_categories WHERE id = ?", (category_id,)).fetchone()
        return dict(row)


def apply_document_organization(store, changes):
    with store.connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        for change in changes:
            row = connection.execute(f"SELECT {DOCUMENT_FIELDS} FROM documents WHERE id = ?", (change.id,)).fetchone()
            if row is None or document_revision(row) != change.revision:
                raise HTTPException(409, STALE_PREVIEW)
            parent_id = None
            p_zh = (change.parent_category_zh or "").strip()
            p_en = (change.parent_category_en or p_zh).strip()
            if p_zh and category_key(p_zh) != category_key(change.category_zh):
                parent_id = ensure_document_category(connection, p_zh, p_en, parent_id=None)
            category_id = ensure_document_category(connection, change.category_zh, change.category_en, parent_id=parent_id)
            connection.execute(
                "UPDATE documents SET title_zh = ?, title_en = ?, category_id = ? WHERE id = ?",
                (change.title_zh, change.title_en, category_id, change.id),
            )
    return {"updated": len(changes)}


def extract_json_payload(raw_text: str) -> dict:
    text = (raw_text or "").strip()
    if not text:
        raise ValueError("请粘贴 Web AI 返回的 JSON 内容。")
    candidates = [text]
    for match in FENCED_JSON_RE.findall(text):
        cleaned = match.strip()
        if cleaned:
            candidates.insert(0, cleaned)
    first_brace = text.find("{")
    last_brace = text.rfind("}")
    if first_brace != -1 and last_brace > first_brace:
        candidates.append(text[first_brace : last_brace + 1])
    for candidate in candidates:
        try:
            parsed = json.loads(candidate)
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            continue
    raise ValueError("无法解析 JSON，请确认粘贴的是包含 `changes` 数组的合法 JSON 对象。")


def build_document_organization_prompt(
    store,
    identifiers,
    *,
    text_reader=None,
    mode: str = "edit",
    instruction: str = "",
):
    categories, documents = organization_snapshot(store, identifiers)
    by_id = {cat["id"]: cat for cat in categories}
    cat_lines = []
    for cat in categories:
        if cat.get("parent_id") and cat["parent_id"] in by_id:
            parent = by_id[cat["parent_id"]]
            cat_lines.append(f"- {parent['name_zh']} / {cat['name_zh']}  ({parent['name_en']} / {cat['name_en']})")
        elif not cat.get("parent_id"):
            cat_lines.append(f"- {cat['name_zh']} ({cat['name_en']})")

    doc_blocks = []
    for idx, identifier in enumerate(identifiers, start=1):
        doc = documents[identifier]
        excerpt = ""
        if text_reader is not None:
            try:
                _, text = text_reader(store, identifier, limit=600)
                excerpt = " ".join(text.split())[:420]
            except Exception:
                excerpt = ""
        current_cat_label = "未分类"
        if doc.get("category_id") and doc["category_id"] in by_id:
            cat = by_id[doc["category_id"]]
            if cat.get("parent_id") and cat["parent_id"] in by_id:
                parent = by_id[cat["parent_id"]]
                current_cat_label = f"{parent['name_zh']} / {cat['name_zh']}"
            else:
                current_cat_label = cat["name_zh"]
        block = [
            f"{idx}. `id`: `{doc['id']}`",
            f"   - 文件名：`{doc['name']}`",
            f"   - 现有分类：{current_cat_label}",
        ]
        if doc.get("title_zh") or doc.get("title_en"):
            block.append(f"   - 现有显示名：{doc.get('title_zh') or '—'} / {doc.get('title_en') or '—'}")
        if excerpt:
            block.append(f"   - 内容摘要：{excerpt}")
        doc_blocks.append("\n".join(block))

    example_json = json.dumps(
        {
            "changes": [
                {
                    "id": identifiers[0],
                    "title_zh": "CS336 作业 1：从零实现语言模型基础",
                    "title_en": "CS336 Assignment 1: Language Model Basics",
                    "parent_category_zh": "机器学习",
                    "parent_category_en": "Machine Learning",
                    "category_zh": "CS336",
                    "category_en": "CS336",
                }
            ]
        },
        ensure_ascii=False,
        indent=2,
    )

    is_edit_mode = mode == "edit"
    clean_instruction = (instruction or "").strip()
    heading = (
        "# TorchCode 文档书架 · 局部微调模式（增量编辑）"
        if is_edit_mode
        else "# TorchCode 文档书架整理（两级分类 + 双语标题）"
    )
    intro = (
        "当前为**局部微调模式**：仅针对下方选中的待调整文档生成规范双语标题与两级分类（未出现在列表中的书架文档保持 100% 不变；无需改动的文档也可省略）。优先严格复用书架现有分类。"
        if is_edit_mode
        else "请阅读下方文档列表，为每份文档生成清晰规范的中英文标题与**两级分类**（例如一级领域 `机器学习 / Machine Learning` + 二级子类 `CS336 / CS336`；如果某类不需要细分，也可只填 `category_zh`/`category_en` 并将 `parent_category_*` 设为 `null`）。"
    )

    prompt = "\n".join([
        heading,
        "",
        intro,
        "",
        *([
            "## 本次微调要求（优先严格执行）",
            clean_instruction,
            "",
        ] if clean_instruction else []),
        "## 输出要求",
        (
            "1. **只输出一个合法 JSON 代码块**（不要多余寒暄），`changes` 数组仅包含需要修改的文档并原样保留其 `id`（若仅改分类不改标题，请沿用其现有显示名）。"
            if is_edit_mode
            else "1. **只输出一个合法 JSON 代码块**（不要多余寒暄），`changes` 数组必须覆盖下方所有文档且原样保留每份文档的 `id`。"
        ),
        "2. 同一课程或系列的文档尽量归入同一个一级领域 + 二级子类（例如 `机器学习` → `CS336`）。",
        "3. `title_zh`（简体中文）和 `title_en`（英文）简短易读，便于书架快速检索。",
        "",
        *([
            "## 书架现有分类（优先复用）",
            *cat_lines,
            "",
        ] if cat_lines else []),
        "## 返回 JSON 模板",
        "```json",
        example_json,
        "```",
        "",
        f"## 待整理文档（共 {len(identifiers)} 份）",
        *doc_blocks,
        "",
    ])
    return {"prompt": prompt, "document_count": len(identifiers)}


def parse_web_ai_document_organization(store, raw_text: str, identifiers: list[str]):
    categories, documents = organization_snapshot(store, identifiers)
    parsed = extract_json_payload(raw_text)
    raw_changes = parsed.get("changes")
    if not isinstance(raw_changes, list) or not raw_changes:
        raise ValueError("JSON 中缺少非空的 `changes` 数组。")

    suggestions: list[DocumentSuggestion] = []
    seen: set[str] = set()
    for entry in raw_changes:
        if not isinstance(entry, dict):
            raise ValueError("`changes` 中的每一项必须是 JSON 对象。")
        cleaned = dict(entry)
        if not cleaned.get("id") and cleaned.get("document_id"):
            cleaned["id"] = cleaned["document_id"]
        # Allow Web AI to write "机器学习/CS336" directly into category_zh/category_en
        cat_zh = str(cleaned.get("category_zh") or "").strip()
        cat_en = str(cleaned.get("category_en") or cat_zh).strip()
        if "/" in cat_zh and not cleaned.get("parent_category_zh"):
            p_zh, c_zh = [part.strip() for part in cat_zh.split("/", 1)]
            if p_zh and c_zh:
                cleaned["parent_category_zh"] = p_zh
                cleaned["category_zh"] = c_zh
        if "/" in cat_en and not cleaned.get("parent_category_en"):
            p_en, c_en = [part.strip() for part in cat_en.split("/", 1)]
            if p_en and c_en:
                cleaned["parent_category_en"] = p_en
                cleaned["category_en"] = c_en
        if not cleaned.get("parent_category_zh"):
            cleaned["parent_category_zh"] = None
        if not cleaned.get("parent_category_en"):
            cleaned["parent_category_en"] = cleaned["parent_category_zh"]
        allowed_keys = {"id", "title_zh", "title_en", "category_zh", "category_en", "parent_category_zh", "parent_category_en"}
        suggestion = DocumentSuggestion.model_validate({k: v for k, v in cleaned.items() if k in allowed_keys})
        if suggestion.id not in documents:
            continue
        if suggestion.id in seen:
            continue
        seen.add(suggestion.id)
        suggestions.append(suggestion)

    if not suggestions:
        raise ValueError("返回的 JSON 中没有匹配当前待整理文档的 `id`。")

    pairs = [(cat["name_zh"], cat["name_en"]) for cat in categories]
    canonical = list(canonical_suggestions(suggestions, pairs))
    changes = [
        DocumentOrganizationChange(
            **item.model_dump(),
            revision=documents[item.id]["revision"],
        ).model_dump()
        for item in canonical
    ]
    return {"changes": changes, "filenames_only": []}
