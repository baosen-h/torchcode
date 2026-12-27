"""Private document storage and bounded legacy Word conversion."""

from io import BytesIO
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
from typing import Literal
from urllib.parse import quote
from urllib.request import Request as UrlRequest, urlopen
from uuid import uuid4
from zipfile import BadZipFile, ZipFile

from defusedxml.ElementTree import fromstring
from defusedxml.common import DefusedXmlException
from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field
from pypdf import PdfReader
from pypdf.errors import PyPdfError
from starlette.concurrency import run_in_threadpool
from xml.etree.ElementTree import ParseError

from api.document_organization import (
    CategoryId,
    DocumentCategoryCreate,
    DocumentId,
    DocumentOrganizationApply,
    DocumentTitle,
    apply_document_organization,
    build_document_organization_prompt,
    create_document_category,
    document_categories,
    parse_web_ai_document_organization,
)
from api.library import timestamp

MAX_DOCUMENT_BYTES = 30 * 1024 * 1024
MAX_DOCUMENT_TEXT = 120_000
MAX_ANNOTATIONS_BYTES = 2 * 1024 * 1024
WORD_NAMESPACE = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
DOCUMENT_QUOTA_BYTES = 500 * 1024 * 1024
FORMATS = {"pdf": "application/pdf", "doc": "application/msword",
           "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
           "md": "text/markdown; charset=utf-8", "txt": "text/plain; charset=utf-8"}
METADATA_COLUMNS = "id, name, format, size, created_at, last_opened_at, page, zoom, scroll_top, preview_error, title_zh, title_en, category_id"


class ReadingProgress(BaseModel):
    page: int = Field(default=1, ge=1, le=100000)
    zoom: int = Field(default=100, ge=50, le=250)
    scroll_top: int = Field(default=0, ge=0, le=100_000_000)


class DrawingStroke(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    tool: Literal["pen", "highlighter", "text"] = "pen"
    color: str = Field(min_length=3, max_length=32)
    size: float = Field(ge=0.5, le=48.0)
    opacity: float = Field(default=1.0, ge=0.05, le=1.0)
    points: list[list[float]] = Field(min_length=1, max_length=4000)
    style: Literal["calligraphy", "mono"] | None = None
    text: str | None = Field(default=None, max_length=240)
    font: Literal["handwriting", "sans", "serif", "mono"] | None = None


class HandwritingRecognizeRequest(BaseModel):
    width: int = Field(ge=32, le=4096)
    height: int = Field(ge=32, le=4096)
    language: Literal["zh-Hans", "en"] = "zh-Hans"
    ink: list[list[list[float]]] = Field(min_length=1, max_length=40)


class TextHighlight(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    page: int = Field(default=1, ge=1, le=100000)
    color: Literal["yellow", "green", "blue", "rose"] = "yellow"
    quote: str = Field(default="", max_length=4000)
    note: str = Field(default="", max_length=4000)
    rects: list[list[float]] = Field(default_factory=list, max_length=120)
    created_at: str = Field(default="", max_length=64)


class AnswerArea(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    page: int = Field(default=1, ge=1, le=100000)
    x: float = Field(default=0.0, ge=0.0, le=0.95)
    y: float = Field(default=0.45, ge=0.02, le=0.98)
    width: float = Field(default=1.0, ge=0.12, le=1.0)
    height: float = Field(default=0.26, ge=0.06, le=2.0)
    paper: Literal["grid", "lined", "blank"] = "grid"
    text: str = Field(default="", max_length=12000)
    font_family: Literal["sans", "serif", "mono"] = "sans"
    font_size: int = Field(default=14, ge=11, le=28)
    text_color: str = Field(default="auto", max_length=32)
    strokes: list[DrawingStroke] = Field(default_factory=list, max_length=400)
    images: list[str] = Field(default_factory=list, max_length=20)
    collapsed: bool = False


class DocumentAnnotationsPayload(BaseModel):
    pages: dict[str, list[DrawingStroke]] = Field(default_factory=dict)
    highlights: list[TextHighlight] = Field(default_factory=list, max_length=1000)
    answer_areas: list[AnswerArea] = Field(default_factory=list, max_length=200)


class DocumentRename(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    title_zh: DocumentTitle | None = None
    title_en: DocumentTitle | None = None
    category_id: CategoryId | None = None


class DocumentOrganizationPromptRequest(BaseModel):
    document_ids: list[DocumentId] = Field(min_length=1, max_length=200)
    mode: Literal["edit", "full"] = "edit"
    instruction: str = Field(default="", max_length=2000)


class DocumentOrganizationParseRequest(BaseModel):
    document_ids: list[DocumentId] = Field(min_length=1, max_length=200)
    raw_text: str = Field(min_length=2, max_length=500_000)


def document_name(value):
    name = value.strip()
    if not name or len(name) > 200 or re.search(r'[\\/\x00-\x1f\x7f]', name):
        raise ValueError("文件名不能为空，不能包含路径或控制字符，最长 200 字符。")
    return name


def validate_document(name, content):
    extension = Path(name).suffix.lower().lstrip(".")
    if extension not in FORMATS:
        raise ValueError("支持 PDF、DOC、DOCX、Markdown 和 TXT 文件。")
    if not content:
        raise ValueError("不能上传空文件。")
    if extension == "pdf" and not content.lstrip().startswith(b"%PDF-"):
        raise ValueError("文件内容不是有效的 PDF。")
    if extension == "doc" and not content.startswith(bytes.fromhex("D0CF11E0A1B11AE1")):
        raise ValueError("文件内容不是有效的 DOC，请尝试另存为 DOCX 或 PDF。")
    if extension == "docx":
        try:
            with ZipFile(BytesIO(content)) as archive:
                entries = archive.infolist()
                if len(entries) > 3000 or sum(item.file_size for item in entries) > 64 * 1024 * 1024:
                    raise ValueError("DOCX 解压后内容过大，请拆分后上传。")
                if "word/document.xml" not in archive.namelist():
                    raise ValueError("文件内容不是有效的 DOCX。")
        except BadZipFile as error:
            raise ValueError("文件内容不是有效的 DOCX。") from error
    if extension in {"md", "txt"}:
        try:
            content.decode("utf-8-sig")
        except UnicodeDecodeError as error:
            raise ValueError("文本文档请使用 UTF-8 编码。") from error
    return extension


def convert_legacy_word(content):
    executable = os.environ.get("TORCHCODE_LIBREOFFICE") or shutil.which("libreoffice") or shutil.which("soffice")
    if not executable:
        return None, "DOC 原件已保存。服务器未安装 LibreOffice，暂时无法预览；可下载原件，或上传 DOCX/PDF。"
    with tempfile.TemporaryDirectory(prefix="torchcode-document-") as temporary:
        root = Path(temporary)
        source = root / "document.doc"
        source.write_bytes(content)
        try:
            result = subprocess.run([executable, "-env:UserInstallation=" + (root / "profile").as_uri(),
                                     "--headless", "--convert-to", "pdf", "--outdir", str(root), str(source)],
                                    stdin=subprocess.DEVNULL, capture_output=True, timeout=60,
                                    **({"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}))
            target = root / "document.pdf"
            if result.returncode or not target.is_file() or target.stat().st_size > MAX_DOCUMENT_BYTES:
                return None, "DOC 原件已保存，但转换预览失败。请下载原件，或另存为 DOCX/PDF 后上传。"
            preview = target.read_bytes()
            if not preview.startswith(b"%PDF-"):
                return None, "DOC 预览无效，请下载原件阅读。"
            return preview, ""
        except (OSError, subprocess.TimeoutExpired):
            return None, "DOC 原件已保存，但预览转换超时或不可用。请下载原件阅读。"


def save_document(store, name, content):
    name = document_name(name)
    extension = validate_document(name, content)
    preview, preview_error = (None, "")
    if extension == "doc":
        preview, preview_error = convert_legacy_word(content)
    identifier = "document_" + uuid4().hex
    with store.connection() as database:
        database.execute("BEGIN IMMEDIATE")
        used = database.execute("SELECT COALESCE(SUM(size + COALESCE(length(preview), 0)), 0) FROM documents").fetchone()[0]
        if used + len(content) + len(preview or b"") > DOCUMENT_QUOTA_BYTES:
            raise HTTPException(413, "文档存储已达到 500 MB，请删除不需要的文件后重试。")
        database.execute("""INSERT INTO documents (id, name, format, size, content, preview, preview_error, created_at)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                         (identifier, name, extension, len(content), content, preview, preview_error, timestamp()))
        return dict(database.execute(f"SELECT {METADATA_COLUMNS} FROM documents WHERE id = ?", (identifier,)).fetchone())


def word_paragraphs(content):
    with ZipFile(BytesIO(content)) as archive:
        document = fromstring(archive.read("word/document.xml"))
    for paragraph in document.iter(WORD_NAMESPACE + "p"):
        yield "".join(part.text or "" for part in paragraph.iter(WORD_NAMESPACE + "t"))


def pdf_pages(content):
    pdf = PdfReader(BytesIO(content))
    if pdf.is_encrypted and not pdf.decrypt(""):
        raise HTTPException(422, "此 PDF 需要密码，请上传已解锁的副本。")
    for page in pdf.pages:
        yield page.extract_text() or ""


def collect_document_text(sections, limit):
    parts = []
    remaining = limit + 1
    for section in sections:
        if not section.strip():
            continue
        part = ("\n\n" if parts else "") + section
        parts.append(part[:remaining])
        remaining -= len(parts[-1])
        if remaining <= 0:
            break
    return "".join(parts)


def read_document_text(store, identifier, *, limit=MAX_DOCUMENT_TEXT, page: int | None = None):
    with store.connection() as database:
        row = database.execute("SELECT name, format, content, preview, preview_error FROM documents WHERE id = ?",
                               (identifier,)).fetchone()
    if row is None:
        raise HTTPException(404, "文档不存在，可能已被删除。")
    if row["format"] == "doc" and not row["preview"]:
        raise HTTPException(422, row["preview_error"])
    try:
        if row["format"] in {"md", "txt"}:
            text = row["content"].decode("utf-8-sig").strip()[:limit + 1]
        elif row["format"] == "docx":
            text = collect_document_text(word_paragraphs(row["content"]), limit)
        else:
            raw_pdf = row["preview"] if row["format"] == "doc" else row["content"]
            if page is not None:
                pdf = PdfReader(BytesIO(raw_pdf))
                if pdf.is_encrypted and not pdf.decrypt(""):
                    raise HTTPException(422, "此 PDF 需要密码，请上传已解锁的副本。")
                if page < 1 or page > len(pdf.pages):
                    raise HTTPException(404, f"第 {page} 页超出文档总页数（共 {len(pdf.pages)} 页）。")
                text = (pdf.pages[page - 1].extract_text() or "").strip()[:limit + 1]
                return row["name"], text
            text = collect_document_text(pdf_pages(raw_pdf), limit)
    except HTTPException:
        raise
    except (ValueError, KeyError, TypeError, IndexError, OverflowError, RecursionError,
            BadZipFile, ParseError, DefusedXmlException, PyPdfError) as error:
        raise HTTPException(422, "无法提取此文档的文字。") from error
    if not text.strip():
        raise HTTPException(422, "此文档没有可提取的文字。扫描版 PDF 请先进行文字识别。")
    return row["name"], text


def byte_range(header, size):
    start, separator, end = header.removeprefix("bytes=").partition("-")
    if not header.startswith("bytes=") or not separator or not (start or end) or size < 1:
        return None
    if any(value and (not value.isascii() or not value.isdecimal() or len(value) > 20) for value in (start, end)):
        return None
    if not start:
        length = min(int(end), size)
        return (size - length, size - 1) if length else None
    first = int(start)
    last = min(int(end), size - 1) if end else size - 1
    return (first, last) if first <= last else None


def read_document_range(database, row_id, column, start, count):
    if hasattr(database, "blobopen"):
        with database.blobopen("documents", column, row_id, readonly=True) as blob:
            blob.seek(start)
            return blob.read(count)
    return database.execute(f"SELECT substr({column}, ?, ?) FROM documents WHERE rowid = ?",
                            (start + 1, count, row_id)).fetchone()[0]


def create_document_router(workspace):
    router = APIRouter(prefix="/api/documents", tags=["documents"])

    def find_document(database, identifier, columns):
        row = database.execute(f"SELECT {columns} FROM documents WHERE id = ?", (identifier,)).fetchone()
        if row is None:
            raise HTTPException(404, "文档不存在，可能已被删除。")
        return row

    @router.get("")
    def list_documents():
        with workspace().connection() as database:
            database.execute("BEGIN")
            categories = document_categories(database)
            documents = [dict(row) for row in database.execute(f"SELECT {METADATA_COLUMNS} FROM documents ORDER BY created_at DESC, id")]
            used_bytes = database.execute("SELECT COALESCE(SUM(size + COALESCE(length(preview), 0)), 0) FROM documents").fetchone()[0]
        return JSONResponse(
            {"documents": documents, "categories": categories, "max_file_bytes": MAX_DOCUMENT_BYTES, "quota_bytes": DOCUMENT_QUOTA_BYTES, "used_bytes": used_bytes},
            headers={"Cache-Control": "private, no-store"},
        )

    @router.post("/categories", status_code=201)
    def add_document_category(body: DocumentCategoryCreate):
        return create_document_category(workspace(), body)

    @router.post("/organization/prompt")
    def document_organization_prompt(body: DocumentOrganizationPromptRequest):
        return build_document_organization_prompt(
            workspace(),
            body.document_ids,
            text_reader=read_document_text,
            mode=body.mode,
            instruction=body.instruction,
        )

    @router.post("/organization/parse")
    def document_organization_parse(body: DocumentOrganizationParseRequest):
        try:
            return parse_web_ai_document_organization(workspace(), body.raw_text, body.document_ids)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc

    @router.post("/organization/apply")
    def document_organization_apply(body: DocumentOrganizationApply):
        return apply_document_organization(workspace(), body.changes)

    @router.post("", status_code=201)
    async def upload_document(request: Request, name: str = Query(min_length=1, max_length=200)):
        document_name(name)
        content = bytearray()
        async for chunk in request.stream():
            if len(content) + len(chunk) > MAX_DOCUMENT_BYTES:
                raise HTTPException(413, "单份文档不能超过 30 MB。")
            content.extend(chunk)
        return await run_in_threadpool(save_document, workspace(), name, bytes(content))

    @router.api_route("/{identifier}/content", methods=["GET", "HEAD"])
    def get_content(identifier: str, request: Request, preview: bool = False, download: bool = False):
        with workspace().connection() as database:
            database.execute("BEGIN")
            row = find_document(database, identifier, "rowid, name, format, size, length(preview) AS preview_size, preview_error")
            is_preview = preview and row["format"] == "doc"
            if is_preview and not row["preview_size"]:
                raise HTTPException(422, row["preview_error"])
            size = row["preview_size"] if is_preview else row["size"]
            column = "preview" if is_preview else "content"
            media_type = "application/pdf" if is_preview else FORMATS[row["format"]]
            disposition = "attachment" if download else "inline"
            headers = {
                "Content-Disposition": f"{disposition}; filename*=UTF-8''{quote(row['name'], safe='')}",
                "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Accept-Ranges": "bytes",
            }
            requested = request.headers.get("range") if request.method == "GET" and not request.headers.get("if-range") else None
            if requested and "," not in requested:
                bounds = byte_range(requested, size)
                if bounds is None:
                    return Response(status_code=416, headers={**headers, "Content-Range": f"bytes */{size}"})
                start, end = bounds
                content = read_document_range(database, row["rowid"], column, start, end - start + 1)
                return Response(content, status_code=206, media_type=media_type,
                                headers={**headers, "Content-Range": f"bytes {start}-{end}/{size}"})
            headers["Content-Length"] = str(size)
            content = database.execute(f"SELECT {column} FROM documents WHERE id = ?", (identifier,)).fetchone()[0] if request.method == "GET" else b""
            return Response(content, media_type=media_type, headers=headers)

    @router.get("/{identifier}/text")
    def get_document_text(identifier: str, page: int | None = Query(default=None, ge=1, le=100000)):
        _, text = read_document_text(workspace(), identifier, page=page)
        return JSONResponse({"text": text[:MAX_DOCUMENT_TEXT], "truncated": len(text) > MAX_DOCUMENT_TEXT},
                            headers={"Cache-Control": "private, no-store"})

    @router.patch("/{identifier}/progress")
    def save_progress(identifier: str, body: ReadingProgress):
        with workspace().connection() as database:
            find_document(database, identifier, "id")
            database.execute("UPDATE documents SET page = ?, zoom = ?, scroll_top = ?, last_opened_at = ? WHERE id = ?",
                             (body.page, body.zoom, body.scroll_top, timestamp(), identifier))
        return {"saved": True}

    @router.get("/{identifier}/annotations")
    def get_annotations(identifier: str):
        with workspace().connection() as database:
            row = find_document(database, identifier, "annotations_json")
        raw = row["annotations_json"] or "{}"
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError:
            parsed = {}
        pages = parsed.get("pages") if isinstance(parsed, dict) and isinstance(parsed.get("pages"), dict) else {}
        highlights = parsed.get("highlights") if isinstance(parsed, dict) and isinstance(parsed.get("highlights"), list) else []
        answer_areas = parsed.get("answer_areas") if isinstance(parsed, dict) and isinstance(parsed.get("answer_areas"), list) else []
        return JSONResponse(
            {"pages": pages, "highlights": highlights, "answer_areas": answer_areas},
            headers={"Cache-Control": "private, no-store"},
        )

    @router.put("/{identifier}/annotations")
    def save_annotations(identifier: str, body: DocumentAnnotationsPayload):
        def compact_stroke_list(raw_strokes):
            result = []
            for stroke in raw_strokes[:500]:
                compact_points = [
                    [round(max(-1.0, min(2.0, float(pt[0]))), 5), round(max(0.0, min(1.0, float(pt[1]))), 5)]
                    for pt in stroke.points
                    if len(pt) >= 2
                ]
                if not compact_points:
                    continue
                item = {
                    "id": stroke.id,
                    "tool": stroke.tool,
                    "color": stroke.color,
                    "size": round(stroke.size, 2),
                    "opacity": round(stroke.opacity, 2),
                    "points": compact_points,
                }
                if stroke.style:
                    item["style"] = stroke.style
                if stroke.text:
                    item["text"] = stroke.text.strip()[:240]
                if stroke.font:
                    item["font"] = stroke.font
                result.append(item)
            return result

        cleaned_pages: dict[str, list[dict]] = {}
        stroke_count = 0
        for page_key, strokes in body.pages.items():
            key = str(page_key).strip()
            if not key or len(key) > 16 or not strokes:
                continue
            compact_strokes = compact_stroke_list(strokes)
            if compact_strokes:
                cleaned_pages[key] = compact_strokes
                stroke_count += len(compact_strokes)
        cleaned_highlights = []
        for hl in body.highlights[:1000]:
            compact_rects = [
                [
                    round(max(0.0, min(1.0, float(r[0]))), 5),
                    round(max(0.0, min(1.0, float(r[1]))), 5),
                    round(max(0.0, min(1.0, float(r[2]))), 5),
                    round(max(0.0, min(1.0, float(r[3]))), 5),
                ]
                for r in hl.rects
                if len(r) >= 4 and float(r[2]) > 0 and float(r[3]) > 0
            ]
            cleaned_highlights.append({
                "id": hl.id,
                "page": hl.page,
                "color": hl.color,
                "quote": hl.quote.strip(),
                "note": hl.note.strip(),
                "rects": compact_rects,
                "created_at": hl.created_at or timestamp(),
            })
        cleaned_areas = []
        for area in body.answer_areas[:200]:
            ax = round(max(0.0, min(0.92, float(area.x))), 5)
            ay = round(max(0.02, min(0.98, float(area.y))), 5)
            aw = round(max(0.12, min(1.0 - ax, float(area.width))), 5)
            ah = round(max(0.06, min(2.0, float(area.height))), 5)
            cleaned_areas.append({
                "id": area.id,
                "page": area.page,
                "x": ax,
                "y": ay,
                "width": aw,
                "height": ah,
                "paper": area.paper,
                "text": area.text,
                "font_family": area.font_family,
                "font_size": int(area.font_size),
                "text_color": area.text_color,
                "strokes": compact_stroke_list(area.strokes),
                "images": [
                    u.strip()[:512]
                    for u in area.images[:20]
                    if isinstance(u, str) and (u.strip().startswith("/api/images/") or u.strip().startswith("http"))
                ],
                "collapsed": bool(area.collapsed),
            })
        encoded = json.dumps(
            {"pages": cleaned_pages, "highlights": cleaned_highlights, "answer_areas": cleaned_areas},
            ensure_ascii=False,
            separators=(",", ":"),
        )
        if len(encoded.encode("utf-8")) > MAX_ANNOTATIONS_BYTES:
            raise HTTPException(413, "文档涂鸦、高亮与答题区数据超过 2 MB 上限，请清理部分批注后重试。")
        with workspace().connection() as database:
            find_document(database, identifier, "id")
            database.execute("UPDATE documents SET annotations_json = ? WHERE id = ?", (encoded, identifier))
        return {
            "saved": True,
            "stroke_count": stroke_count,
            "highlight_count": len(cleaned_highlights),
            "answer_area_count": len(cleaned_areas),
        }

    @router.patch("/{identifier}")
    def rename_document(identifier: str, body: DocumentRename):
        name = document_name(body.name)
        with workspace().connection() as database:
            database.execute("BEGIN IMMEDIATE")
            row = find_document(database, identifier, "format")
            if Path(name).suffix.lower() != "." + row["format"]:
                raise ValueError("重命名时请保留原文件扩展名。")
            if body.category_id and not database.execute("SELECT 1 FROM document_categories WHERE id = ?", (body.category_id,)).fetchone():
                raise HTTPException(404, "文档分类不存在。")
            fields = {"name": name, **body.model_dump(exclude_unset=True, exclude={"name"})}
            assignments = ", ".join(f"{field} = ?" for field in fields)
            values = [value if field == "category_id" else value or "" for field, value in fields.items()]
            database.execute(f"UPDATE documents SET {assignments} WHERE id = ?", (*values, identifier))
            return dict(find_document(database, identifier, METADATA_COLUMNS))

    def _call_google_hwr(body: HandwritingRecognizeRequest) -> dict:
        sanitized_ink = []
        for stroke in body.ink[:40]:
            if len(stroke) < 2:
                continue
            raw_xs = stroke[0][:1500]
            raw_ys = stroke[1][:1500]
            raw_ts = stroke[2] if len(stroke) >= 3 else None
            n = min(len(raw_xs), len(raw_ys))
            xs: list[float] = []
            ys: list[float] = []
            ts: list[int] = []
            for idx in range(n):
                x_val = float(raw_xs[idx])
                y_val = float(raw_ys[idx])
                if not (math.isfinite(x_val) and math.isfinite(y_val)):
                    continue
                if raw_ts is not None and idx < len(raw_ts):
                    t_val = float(raw_ts[idx])
                    if not math.isfinite(t_val):
                        t_int = idx * 16
                    else:
                        t_int = max(0, min(86_400_000, int(round(t_val))))
                else:
                    t_int = idx * 16
                xs.append(round(x_val, 1))
                ys.append(round(y_val, 1))
                ts.append(t_int)
            if len(xs) < 2:
                continue
            sanitized_ink.append([xs, ys, ts])
        if not sanitized_ink:
            return {"candidates": [], "engine": "empty"}
        payload = json.dumps({
            "options": "enable_pre_space",
            "requests": [{
                "writing_guide": {
                    "writing_area_width": body.width,
                    "writing_area_height": body.height,
                },
                "ink": sanitized_ink,
                "language": body.language,
            }],
        }).encode("utf-8")
        req = UrlRequest(
            "https://inputtools.google.com/request?ime=handwriting&app=mobilesearch&cs=1&oe=UTF-8",
            data=payload,
            headers={"Content-Type": "application/json", "User-Agent": "TorchCode/1.0"},
        )
        try:
            with urlopen(req, timeout=4.5) as resp:
                data = json.loads(resp.read().decode("utf-8"))
        except Exception:
            return {"candidates": [], "engine": "unavailable"}
        raw_candidates: list[str] = []
        if isinstance(data, list) and len(data) >= 2 and data[0] == "SUCCESS":
            groups = data[1]
            if isinstance(groups, list) and groups and isinstance(groups[0], list) and len(groups[0]) >= 2:
                raw_candidates = [str(c).strip() for c in groups[0][1] if str(c).strip()]
        seen: set[str] = set()
        deduped: list[str] = []
        for c in raw_candidates:
            if c not in seen:
                seen.add(c)
                deduped.append(c)
            if len(deduped) >= 6:
                break
        return {"candidates": deduped, "engine": "google-hwr"}

    @router.post("/handwriting/recognize")
    async def recognize_handwriting(body: HandwritingRecognizeRequest):
        return await run_in_threadpool(_call_google_hwr, body)

    @router.delete("/{identifier}")
    def delete_document(identifier: str):
        with workspace().connection() as database:
            find_document(database, identifier, "id")
            database.execute("DELETE FROM documents WHERE id = ?", (identifier,))
            used_bytes = database.execute("SELECT COALESCE(SUM(size + COALESCE(length(preview), 0)), 0) FROM documents").fetchone()[0]
        return {"deleted": True, "used_bytes": used_bytes}

    return router
