"""Bilingual document metadata, shared categories, and reviewable AI suggestions."""

from hashlib import sha256
import json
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
CATEGORY_FIELDS = "id, name_zh, name_en"
DOCUMENT_PREVIEW_BATCH_SIZE = 8
DOCUMENT_EXCERPT_LENGTH = 1600
DOCUMENT_SCHEMA_VERSION = "schema.documents.bilingual-organization.v1"
STALE_PREVIEW = "文档资料已变化，请重新生成建议。"


class DocumentOrganization(BaseModel):
    model_config = ConfigDict(extra="forbid")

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


def migrate_document_organization(connection):
    if connection.execute("SELECT 1 FROM metadata WHERE key = ?", (DOCUMENT_SCHEMA_VERSION,)).fetchone():
        return
    connection.execute("""CREATE TABLE IF NOT EXISTS document_categories (
        id TEXT PRIMARY KEY, name_zh TEXT NOT NULL, name_en TEXT NOT NULL,
        key_zh TEXT NOT NULL UNIQUE, key_en TEXT NOT NULL UNIQUE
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


def document_categories(connection):
    return [dict(row) for row in connection.execute(f"SELECT {CATEGORY_FIELDS} FROM document_categories ORDER BY name_zh, id")]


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
        yield suggestion.model_copy(update={"category_zh": canonical[0], "category_en": canonical[1]})


def ensure_document_category(connection, name_zh, name_en):
    key_zh, key_en = map(category_key, (name_zh, name_en))
    matches = connection.execute(
        "SELECT id FROM document_categories WHERE key_zh = ? OR key_en = ?", (key_zh, key_en)
    ).fetchall()
    if len(matches) > 1:
        raise HTTPException(409, "分类的中英文名称指向不同分类，请重新生成建议。")
    if matches:
        return matches[0]["id"]
    identifier = "document_category_" + sha256(json.dumps([key_zh, key_en], ensure_ascii=False).encode()).hexdigest()[:32]
    connection.execute("INSERT INTO document_categories VALUES (?, ?, ?, ?, ?)", (identifier, name_zh, name_en, key_zh, key_en))
    return identifier


def apply_document_organization(store, changes):
    with store.connection() as connection:
        connection.execute("BEGIN IMMEDIATE")
        for change in changes:
            row = connection.execute(f"SELECT {DOCUMENT_FIELDS} FROM documents WHERE id = ?", (change.id,)).fetchone()
            if row is None or document_revision(row) != change.revision:
                raise HTTPException(409, STALE_PREVIEW)
            category_id = ensure_document_category(connection, change.category_zh, change.category_en)
            connection.execute("UPDATE documents SET title_zh = ?, title_en = ?, category_id = ? WHERE id = ?",
                               (change.title_zh, change.title_en, category_id, change.id))
    return {"updated": len(changes)}

