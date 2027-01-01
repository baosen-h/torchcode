from __future__ import annotations

import json
import os
import re
import sqlite3
import sys
from contextlib import asynccontextmanager
from contextvars import ContextVar
from datetime import datetime, timezone
from functools import lru_cache
from hashlib import sha256
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator
from starlette.concurrency import run_in_threadpool

sys.path.append(str(Path(__file__).resolve().parent.parent))

from api.auth import AccountStore, WISH_REVIEW_PATH, add_authentication, configured_origin
from api.problem_annotations import (
    ProblemAnnotation,
    ProblemDrawingsPayload,
    create_problem_annotations_router,
)
from api.wishes import create_wish_review_router, create_wish_router, load_visual_assets_payload, wish_agent_token, wish_store_for
from api.custom_runner import run_custom_code, run_builtin_code as execute_code
from api.demo_hub import DemoHub, create_demo_router
from api.environments import EnvironmentManager, EnvironmentBusyError
from api.environment_routes import create_environment_router
from api.documents import create_document_router, read_document_text
from api.library import LibraryStore, TestCasesConflictError, empty_progress, imported_task_id, timestamp
from api.library_view import library_summaries
from api.learning_review import LearningReview, ReviewInput, ReviewConflictError, record_review
from api.parser import get_all_templates
from api.problem_agent import create_problem_agent, initialize_problem_agent
from api.problem_content import inspect_problem_quality, summarize_pack_quality
from api.project_export import (
    ProjectCategoryCreate,
    ProjectExportRequest,
    ProjectPlanInput,
    ProjectPlanRawRequest,
    ProjectSettingsPatchRequest,
    SavedProjectExportRequest,
    build_content_project_prompt_bundle,
    build_project_zip,
    build_saved_project_zip,
    build_web_ai_prompt_bundle,
    extract_json_object,
    find_dangling_module_refs,
    merge_project_patch,
    parse_llm_json_with_diagnostics,
    validate_project_plan,
)
from api.study_plans import StudyPlanBackup, StudyPlanInput, StudyPlanPack
from api.images import IMAGE_ID, MAX_IMAGE_BYTES
from api.problem_content import ProblemExample, ProblemImage, ProblemIntuition, ProblemPatchPack, append_examples, append_images, append_intuition
from api.version import API_VERSION, backend_revision
from torch_judge.tasks import TASKS


Difficulty = Literal["", "Easy", "Medium", "Hard"]
Status = Literal["todo", "attempted", "solved"]
MAX_TEXT_LENGTH = 1_000_000
MAX_MARKDOWN_LENGTH = 5_000_000
BUILTIN_SOURCE_URL = "https://github.com/duoan/TorchCode"
MAX_IMPORT_BYTES = 5 * 1024 * 1024


class ProblemFields(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    title_en: str = Field(default="", max_length=200)
    description: str = Field(default="", max_length=MAX_MARKDOWN_LENGTH)
    description_en: str = Field(default="", max_length=MAX_MARKDOWN_LENGTH)
    solution: str = Field(default="", max_length=MAX_MARKDOWN_LENGTH)
    solution_en: str = Field(default="", max_length=MAX_MARKDOWN_LENGTH)
    difficulty: Difficulty = ""
    initial_code: str = Field(default="", max_length=MAX_TEXT_LENGTH)
    source_url: str = Field(default="", max_length=2000)

    @field_validator("title")
    @classmethod
    def validate_title(cls, value):
        if not value.strip():
            raise ValueError("请填写问题标题")
        return value.strip()

    @field_validator("source_url")
    @classmethod
    def validate_source(cls, value):
        value = value.strip()
        if value and (urlsplit(value).scheme not in {"http", "https"} or not urlsplit(value).netloc):
            raise ValueError("来源链接需要使用 http:// 或 https://")
        return value


class TaskInput(ProblemFields):
    category_ids: list[str] = Field(default_factory=list, max_length=100)


CategoryKind = Literal["domain", "topic", "track"]


class CategoryInput(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    name_zh: str | None = Field(default=None, max_length=60)
    name_en: str | None = Field(default=None, max_length=60)
    parent_id: str | None = Field(default=None, max_length=120)
    kind: CategoryKind | None = None

    @field_validator("name_zh", "name_en")
    @classmethod
    def trim_label(cls, value):
        return value.strip() if value is not None else None

    @field_validator("name")
    @classmethod
    def validate_name(cls, value):
        if not value.strip():
            raise ValueError("分类名称不能为空")
        return value.strip()


class CategorySelection(BaseModel):
    category_ids: list[str] = Field(max_length=100)


class CategoryOrder(BaseModel):
    category_ids: list[str] = Field(max_length=1000)


class MergeCategory(BaseModel):
    target_id: str


class ProgressChange(BaseModel):
    status: Status = "todo"
    code: str = Field(default="", max_length=MAX_TEXT_LENGTH)
    notes: str = Field(default="", max_length=MAX_MARKDOWN_LENGTH)
    draft_updated_at: datetime | None = None

    @field_validator("draft_updated_at")
    @classmethod
    def validate_draft_time(cls, value):
        if value is not None and value.tzinfo is None:
            raise ValueError("保存时间必须包含时区")
        return value


class TestCaseInput(BaseModel):
    id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,100}$")
    name: str = Field(min_length=1, max_length=100)
    code: str = Field(default="", max_length=100_000)
    enabled: bool = True

    @model_validator(mode="after")
    def validate_case(self):
        self.name = self.name.strip()
        if not self.name:
            raise ValueError("请填写测试用例名称")
        if self.enabled and not self.code.strip():
            raise ValueError(f"请填写“{self.name}”的测试代码，或暂时停用该用例")
        return self


def validate_test_cases(cases):
    if len({test.id for test in cases}) != len(cases):
        raise ValueError("测试用例 ID 不能重复")
    if sum(len(test.code) for test in cases) > MAX_TEXT_LENGTH:
        raise ValueError("测试代码总长度不能超过 100 万字符")
    return cases


class TestCaseSuite(BaseModel):
    test_cases: list[TestCaseInput] = Field(default_factory=list, max_length=50)
    expected_revision: int = Field(ge=0)

    @field_validator("test_cases")
    @classmethod
    def validate_suite(cls, values):
        return validate_test_cases(values)


class ImportTestCase(TestCaseInput):
    model_config = ConfigDict(extra="forbid")


class ImportProblem(ProblemFields):
    model_config = ConfigDict(extra="forbid")
    key: str = Field(pattern=r"^[a-z0-9][a-z0-9._-]{0,99}$")
    target_id: str | None = Field(default=None, max_length=120)
    categories: list[str] = Field(default_factory=list, max_length=100)
    test_cases: list[ImportTestCase] = Field(default_factory=list, max_length=50)
    examples: list[ProblemExample] = Field(default_factory=list, max_length=8)
    images: list[ProblemImage] = Field(default_factory=list, max_length=8)
    intuition: ProblemIntuition | None = None

    @model_validator(mode="after")
    def render_content(self):
        self.description = append_images(append_examples(self.description, self.examples), self.images)
        if self.description_en:
            self.description_en = append_images(append_examples(self.description_en, self.examples, language="en"), self.images, language="en")
        if self.intuition is not None:
            self.solution = append_intuition(self.solution, self.intuition)
            if self.solution_en:
                self.solution_en = append_intuition(self.solution_en, self.intuition)
        if max(len(self.description), len(self.description_en), len(self.solution), len(self.solution_en)) > MAX_MARKDOWN_LENGTH:
            raise ValueError("示例、直觉卡片或配图加入后，题面/题解超过长度限制")
        return self

    @field_validator("categories")
    @classmethod
    def validate_categories(cls, values):
        names = {}
        for value in values:
            cleaned = value.strip()
            if "/" in cleaned:
                left, right = (part.strip() for part in cleaned.split("/", 1))
                if left and right:
                    name = f"{CategoryInput(name=left).name}/{CategoryInput(name=right).name}"
                else:
                    name = CategoryInput(name=cleaned).name
            else:
                name = CategoryInput(name=cleaned).name
            names.setdefault(name.casefold(), name)
        return list(names.values())

    @field_validator("test_cases")
    @classmethod
    def validate_suite(cls, values):
        return validate_test_cases(values)


class ProblemPack(BaseModel):
    model_config = ConfigDict(extra="forbid")
    format: Literal["torchcode-problems"]
    version: Literal[1]
    problems: list[ImportProblem] = Field(min_length=1, max_length=200)
    study_plan: StudyPlanPack | None = None

    @model_validator(mode="after")
    def validate_keys(self):
        keys = {problem.key for problem in self.problems}
        if len(keys) != len(self.problems):
            raise ValueError("文件中的题目 key 不能重复")
        if self.study_plan and self.study_plan.sections:
            section_keys = [key for section in self.study_plan.sections for key in section.keys]
            if len(section_keys) != len(keys) or set(section_keys) != keys:
                raise ValueError("题集章节须按顺序各引用一次题包中的所有题目")
        return self


class SubmitRequest(BaseModel):
    code: str = Field(max_length=MAX_TEXT_LENGTH)
    tests_revision: int | None = Field(default=None, ge=0)


class LegacyRecords(BaseModel):
    solved_ids: list[str] = Field(default_factory=list, max_length=10000)
    drafts: dict[str, str] = Field(default_factory=dict, max_length=10000)

    @field_validator("drafts")
    @classmethod
    def validate_drafts(cls, values):
        if any(len(value) > MAX_TEXT_LENGTH for value in values.values()):
            raise ValueError("代码草稿过长")
        return values


class BackupTask(TaskInput):
    solution: str | None = Field(default=None, max_length=MAX_MARKDOWN_LENGTH)
    id: str = Field(pattern=r"^custom_[a-f0-9]{32}$")
    problem_number: int | None = Field(default=None, ge=1, le=1_000_000_000)
    created_at: str
    updated_at: str
    test_cases: list[TestCaseInput] = Field(default_factory=list, max_length=50)
    tests_revision: int = Field(default=0, ge=0)

    @field_validator("test_cases")
    @classmethod
    def validate_suite(cls, values):
        return validate_test_cases(values)


class BackupCategory(CategoryInput):
    id: str = Field(min_length=1, max_length=100)
    position: int = Field(ge=0)
    created_at: str | None = Field(default=None, max_length=40)


class BackupAssignment(BaseModel):
    task_id: str
    category_id: str


class BackupProgress(BaseModel):
    status: Status
    completion_source: Literal["manual", "tests", "legacy"] | None = None
    solved_at: str | None = None
    code: str | None = Field(default=None, max_length=MAX_TEXT_LENGTH)
    notes: str = Field(default="", max_length=MAX_MARKDOWN_LENGTH)
    draft_updated_at: str = ""
    updated_at: str = ""
    last_opened_at: str | None = None


class BackupTaskTitles(BaseModel):
    title_zh: str = Field(min_length=1, max_length=200)
    title_en: str = Field(min_length=1, max_length=200)


class Backup(BaseModel):
    version: Literal[1]
    next_problem_number: int | None = Field(default=None, ge=1, le=1_000_000_001)
    images: list['BackupImage'] = Field(default_factory=list, max_length=10000)
    exported_at: str
    task_ids: list[str] = Field(max_length=10000)
    custom_tasks: list[BackupTask] = Field(max_length=10000)
    categories: list[BackupCategory] = Field(max_length=1000)
    study_plans: list[StudyPlanBackup] = Field(default_factory=list, max_length=1000)
    task_categories: list[BackupAssignment] = Field(max_length=100000)
    progress: dict[str, BackupProgress] = Field(max_length=10000)
    problem_annotations: dict[str, Annotated[list[ProblemAnnotation], Field(max_length=300)]] = Field(default_factory=dict, max_length=10000)
    problem_drawings: dict[str, ProblemDrawingsPayload] = Field(default_factory=dict, max_length=10000)
    task_titles: dict[str, BackupTaskTitles] = Field(default_factory=dict, max_length=10000)
    learning_reviews: list[LearningReview] = Field(default_factory=list, max_length=10000)

    @model_validator(mode="after")
    def validate_unique_ids(self):
        for values in (self.custom_tasks, self.categories, self.study_plans):
            identifiers = [value.id for value in values]
            if len(identifiers) != len(set(identifiers)):
                raise ValueError("备份中包含重复 ID")
        for annotations in self.problem_annotations.values():
            identifiers = [annotation.id for annotation in annotations]
            if len(identifiers) != len(set(identifiers)):
                raise ValueError("备份中包含重复的批注 ID")
        names = [category.name.casefold() for category in self.categories]
        if len(names) != len(set(names)):
            raise ValueError("备份中包含重名分类")
        review_ids = [review.task_id for review in self.learning_reviews]
        if len(review_ids) != len(set(review_ids)):
            raise ValueError("备份中包含重复的回顾记录")
        return self


class BackupExportRequest(BaseModel):
    task_ids: list[str] | None = Field(default=None, max_length=10000)


class CategoryPlanMerge(BaseModel):
    model_config = ConfigDict(extra="forbid")
    from_id: str = Field(min_length=1, max_length=120)
    into_id: str = Field(min_length=1, max_length=120)


class CategoryPlanRename(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1, max_length=120)
    name_zh: str = Field(min_length=1, max_length=60)
    name_en: str = Field(default="", max_length=80)


class CategoryPlanReassign(BaseModel):
    model_config = ConfigDict(extra="forbid")
    task_id: str = Field(min_length=1, max_length=120)
    category_ids: list[str] = Field(default_factory=list, max_length=20)


class CategoryPlanCreateDomain(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ref: str = Field(min_length=1, max_length=80)
    name_zh: str = Field(min_length=1, max_length=60)
    name_en: str = Field(default="", max_length=80)
    kind: Literal["domain", "track"] = "domain"


class CategoryPlanCreateTopic(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ref: str = Field(min_length=1, max_length=80)
    name_zh: str = Field(min_length=1, max_length=60)
    name_en: str = Field(default="", max_length=80)
    parent_id: str | None = Field(default=None, max_length=120)


class CategoryPlanHierarchy(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1, max_length=120)
    parent_id: str | None = Field(default=None, max_length=120)
    kind: CategoryKind | None = None


class CategoryPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")
    format: Literal["torchcode-category-plan"]
    version: Literal[1]
    create_domains: list[CategoryPlanCreateDomain] = Field(default_factory=list, max_length=100)
    create_topics: list[CategoryPlanCreateTopic] = Field(default_factory=list, max_length=200)
    merges: list[CategoryPlanMerge] = Field(default_factory=list, max_length=500)
    renames: list[CategoryPlanRename] = Field(default_factory=list, max_length=500)
    set_hierarchy: list[CategoryPlanHierarchy] = Field(default_factory=list, max_length=1000)
    delete_empty: list[str] = Field(default_factory=list, max_length=500)
    order: list[str] = Field(default_factory=list, max_length=1000)
    reassign: list[CategoryPlanReassign] = Field(default_factory=list, max_length=2000)
    add_tags: list[CategoryPlanReassign] = Field(default_factory=list, max_length=2000)


class BackupImage(BaseModel):
    id: str = Field(pattern=r'^[a-f0-9]{64}$')
    content_type: Literal['image/png', 'image/jpeg', 'image/webp', 'image/gif']
    content: str = Field(max_length=14_000_000)


class MarkdownInput(BaseModel):
    markdown: str = Field(max_length=MAX_MARKDOWN_LENGTH)


def create_app(database_path=None, environment_manager=None):
    loaded_revision = backend_revision()
    store = LibraryStore(database_path or os.environ.get(
        "TORCHCODE_DB_PATH", str(Path(__file__).resolve().parent.parent / "data" / "library.db")))
    wish_store = wish_store_for(store.path)
    wish_token = wish_agent_token()
    origin = configured_origin("TORCHCODE_AUTH_ORIGIN")
    guest_origin = configured_origin("TORCHCODE_GUEST_ORIGIN")
    if guest_origin and not origin:
        raise ValueError("TORCHCODE_GUEST_ORIGIN requires TORCHCODE_AUTH_ORIGIN")
    accounts = AccountStore(store.path.with_suffix(".accounts.db")) if origin else None
    current_workspace = ContextVar("current_workspace", default=store)
    workspace = current_workspace.get
    course_source = (Path(__file__).resolve().parents[1] / "problem-packs/torchcode-from-zero.json").read_bytes() if os.getenv("TORCHCODE_SYNC_COURSE") == "1" else None
    course_pack = ProblemPack.model_validate_json(course_source).model_dump() if course_source else None
    course_revision = sha256(course_source).hexdigest() if course_source else None

    def synchronize_course(library):
        if course_pack is None:
            return
        with library.connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            current = connection.execute("SELECT value FROM metadata WHERE key = 'torchcode_course_revision'").fetchone()
            if current and current[0] == course_revision:
                return
            library.import_problem_pack(course_pack, True, transaction=connection)
            connection.execute("INSERT OR REPLACE INTO metadata VALUES ('torchcode_course_revision', ?)", (course_revision,))

    templates = get_all_templates()
    environments = environment_manager or EnvironmentManager(store.path.with_suffix(".runtime.json"))
    agent_router = create_problem_agent(
        store, ProblemPack, MAX_IMPORT_BYTES, {task_id: task["title"] for task_id, task in TASKS.items()},
        task_reader=lambda task_id: task_details(task_id), environment_manager=environments,
    )

    @lru_cache(maxsize=128)
    def member_workspace(account_id):
        library = LibraryStore(store.path.with_suffix(".members") / (account_id + ".db"))
        if os.name != "nt":
            library.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            os.chmod(library.path.parent, 0o700)
        library.initialize(set(TASKS))
        synchronize_course(library)
        if os.name != "nt":
            os.chmod(library.path, 0o600)
        return library

    demo_showcase_file = Path(__file__).resolve().parents[1] / "problem-packs/demo-cs336-assignment1.json"
    demo_showcase_bytes = demo_showcase_file.read_bytes() if demo_showcase_file.is_file() else None
    demo_showcase_raw = json.loads(demo_showcase_bytes.decode("utf-8")) if demo_showcase_bytes else None
    demo_showcase_revision = sha256(demo_showcase_bytes).hexdigest() if demo_showcase_bytes else None

    def synchronize_demo_showcase(library):
        if not demo_showcase_raw or not demo_showcase_revision:
            return
        with library.connection() as connection:
            current = connection.execute("SELECT value FROM metadata WHERE key = 'torchcode_demo_showcase_revision'").fetchone()
            if current and current[0] == demo_showcase_revision:
                return
            connection.execute("BEGIN IMMEDIATE")
            connection.execute("DELETE FROM documents")
            connection.execute("DELETE FROM projects")
            connection.execute("DELETE FROM study_plans")
            connection.execute("DELETE FROM custom_tasks")
            connection.execute("DELETE FROM progress")
            pack_payload = {
                "format": demo_showcase_raw.get("format", "torchcode-problems"),
                "version": demo_showcase_raw.get("version", 1),
                "study_plan": demo_showcase_raw.get("study_plan"),
                "problems": demo_showcase_raw.get("problems", []),
            }
            validated = ProblemPack.model_validate(pack_payload).model_dump()
            report = library.import_problem_pack(validated, True, transaction=connection)
            connection.execute("INSERT OR REPLACE INTO metadata VALUES ('torchcode_demo_showcase_revision', ?)", (demo_showcase_revision,))
        # Upsert the single curated CS336 Assignment 1 project linked to those 5 tasks
        project_spec = demo_showcase_raw.get("project")
        if project_spec:
            key_to_id = {item["key"]: item["id"] for item in report.get("problems", [])}
            plan_id = (report.get("study_plan") or {}).get("id")
            modules = []
            for mod in project_spec.get("modules", []):
                tid = key_to_id.get(mod["key"])
                if tid:
                    modules.append({"task_id": tid, "module": mod["module"], "role": mod["role"]})
            library.save_project(
                {
                    "slug": project_spec["slug"],
                    "title": project_spec["title"],
                    "description": project_spec.get("description", ""),
                    "study_plan_id": plan_id,
                    "env_mode": "reuse",
                    "code_source": "draft_or_solution",
                    "modules": modules,
                    "files": project_spec.get("files", []),
                    "commands": {"smoke": "python experiment.py --preset smoke", "full": "python experiment.py --preset full"},
                },
                identifier="project_demo_cs336_assignment_1",
            )

    @lru_cache(maxsize=1)
    def guest_workspace():
        library = LibraryStore(store.path.with_suffix(".guest.db"))
        library.initialize(set(TASKS))
        synchronize_demo_showcase(library)
        return library

    def workspace_for(account):
        if account.role == "guest":
            return guest_workspace()
        return store if account.role == "owner" else member_workspace(account.id)

    demo_hub = DemoHub(store.path.with_suffix(".demo-community.db"))

    @asynccontextmanager
    async def lifespan(application):
        store.initialize(set(TASKS))
        synchronize_course(store)
        initialize_problem_agent(store)
        wish_store.initialize()
        demo_hub.initialize()
        if accounts is not None:
            accounts.initialize()
        try:
            yield
        finally:
            environments.close()

    application = FastAPI(title="TorchCode UI Backend", lifespan=lifespan,
                          **({"docs_url": None, "redoc_url": None, "openapi_url": None} if origin else {}))
    application.state.environments = environments
    application.include_router(create_environment_router(environments))
    application.include_router(create_document_router(workspace))
    application.include_router(create_problem_annotations_router(workspace, set(TASKS)))
    application.include_router(agent_router)
    application.include_router(create_wish_router(wish_store, wish_token))
    application.include_router(create_wish_review_router(wish_store))
    application.include_router(create_demo_router(demo_hub))

    @application.get("/api/visual-assets")
    def list_public_visual_assets(request: Request):
        payload = load_visual_assets_payload()
        account = getattr(request.state, "account", None)
        if account is not None and account.role == "guest":
            payload = {
                **payload,
                "assets": [item for item in payload.get("assets", []) if item.get("status") != "draft"],
            }
        return JSONResponse(payload, headers={"Cache-Control": "private, no-store"})

    @application.exception_handler(EnvironmentBusyError)
    async def environment_busy(request, exception):
        return JSONResponse(status_code=409, content={"detail": str(exception)})
    application.add_middleware(GZipMiddleware, minimum_size=1024)
    application.add_middleware(CORSMiddleware, allow_origins=["*"], allow_credentials=False,
                               allow_methods=["*"], allow_headers=["*"])
    if accounts is not None:
        add_authentication(application, accounts, origin, guest_origin, current_workspace, workspace_for, wish_token)

    @application.middleware("http")
    async def security_response_headers(request, call_next):
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        return response

    @application.middleware("http")
    async def account_model_usage(request, call_next):
        from api.model_usage import usage_scope
        if not request.url.path.startswith("/api/problem-agent/"):
            return await call_next(request)
        with usage_scope(store, workflow=request.url.path.removeprefix("/api/problem-agent/"), stage="request"):
            return await call_next(request)

    @application.exception_handler(sqlite3.IntegrityError)
    async def integrity_error(request, exception):
        return JSONResponse(status_code=409, content={"detail": "分类名称已存在，或数据关联已变化，请检查后重试"})

    @application.exception_handler(ValueError)
    async def invalid_operation(request, exception):
        return JSONResponse(status_code=400, content={"detail": str(exception)})

    @application.exception_handler(KeyError)
    async def missing_record(request, exception):
        return JSONResponse(status_code=404, content={"detail": str(exception.args[0])})

    def library_tasks(snapshot, only_task_id=None):
        assignments = {}
        for assignment in snapshot["task_categories"]:
            assignments.setdefault(assignment["task_id"], []).append(assignment["category_id"])
        builtins = [{"id": task_id, "problem_number": templates.get(task_id, {}).get("problem_number", index), "title": task["title"], "difficulty": task.get("difficulty", ""),
                     "source": "builtin", "source_url": BUILTIN_SOURCE_URL, "hint": task.get("hint", ""),
                     "description": templates.get(task_id, {}).get("description", "Description not found."),
                     "initial_code": templates.get(task_id, {}).get("initial_code", "# Write your code here."),
                     "created_at": "", "updated_at": "", "test_cases": [], "tests_revision": 0}
                    for index, (task_id, task) in enumerate(TASKS.items(), start=1)
                    if only_task_id is None or task_id == only_task_id]
        tasks = builtins + [{**task, "source": "custom", "hint": ""} for task in snapshot["custom_tasks"]]
        return [{**task, **{field: snapshot["task_titles"].get(task["id"], {}).get(field, "") or task.get(field, "")
                           for field in ("title_zh", "title_en")}, "category_ids": assignments.get(task["id"], []),
                 "progress": snapshot["progress"].get(task["id"], empty_progress())} for task in tasks]

    def task_details(task_id, *, record_open=False):
        snapshot = workspace().task_snapshot(task_id, builtin=task_id in TASKS, record_open=record_open)
        if snapshot is None:
            raise HTTPException(status_code=404, detail="题目不存在，可能已被删除")
        return {**library_tasks(snapshot, task_id)[0], "review": next(iter(snapshot["learning_reviews"]), None)}

    @application.get("/api/health")
    def health():
        if origin:
            return {"status": "ok", "service": "torchcode", "api_version": API_VERSION}
        return {"status": "ok", "database_id": store.database_id(), "service": "torchcode",
                "project_root": str(Path(__file__).resolve().parent.parent),
                'api_version': API_VERSION, 'backend_revision': loaded_revision, 'pid': os.getpid()}

    @application.get("/api/local-companion/script")
    def local_companion_script():
        script_path = Path(__file__).resolve().parent.parent / "scripts" / "torchcode_local.py"
        if not script_path.is_file():
            raise HTTPException(status_code=404, detail="本机伴侣脚本不存在。")
        return Response(
            content=script_path.read_bytes(),
            media_type="text/x-python; charset=utf-8",
            headers={"Content-Disposition": 'attachment; filename="torchcode_local.py"'},
        )

    @application.get("/api/local-companion/installer")
    def local_companion_installer(request: Request):
        scheme = request.headers.get("x-forwarded-proto") or request.url.scheme or "https"
        host = request.headers.get("x-forwarded-host") or request.headers.get("host") or request.url.netloc
        base = (origin or f"{scheme}://{host}").rstrip("/")
        script_url = f"{base}/api/local-companion/script"
        kind = (request.query_params.get("os") or "bat").lower().strip()
        if kind == "ps1":
            body = (
                "$ErrorActionPreference = 'Stop'\n"
                "$dir = Join-Path $HOME '.torchcode'\n"
                "New-Item -ItemType Directory -Force -Path $dir | Out-Null\n"
                "$script = Join-Path $dir 'torchcode_local.py'\n"
                "$log = Join-Path $dir 'companion.log'\n"
                "try { $h = Invoke-RestMethod 'http://127.0.0.1:4190/health' -TimeoutSec 2; if ($h.ok) { Write-Host \"TorchCode Local Companion already running (v$($h.version)) on http://127.0.0.1:4190\" -ForegroundColor Green; exit 0 } } catch {}\n"
                f"Invoke-WebRequest -UseBasicParsing -Uri '{script_url}' -OutFile \"$script.tmp\"\n"
                "if (-not (Test-Path \"$script.tmp\") -or (Get-Item \"$script.tmp\").Length -lt 200) { throw 'Failed to download torchcode_local.py.' }\n"
                "Move-Item -Force \"$script.tmp\" $script\n"
                "$py = $null\n"
                "foreach ($name in @('python', 'python3')) {\n"
                "  foreach ($cmd in (Get-Command $name -All -ErrorAction SilentlyContinue)) {\n"
                "    if ($cmd.Source -and ($cmd.Source -notmatch 'WindowsApps')) {\n"
                "      & $cmd.Source -c \"import sys; sys.exit(0 if sys.version_info >= (3, 9) else 1)\" 2>$null\n"
                "      if ($LASTEXITCODE -eq 0) { $py = $cmd.Source; break }\n"
                "    }\n"
                "  }\n"
                "  if ($py) { break }\n"
                "}\n"
                "if (-not $py -and (Get-Command py -ErrorAction SilentlyContinue)) {\n"
                "  $cand = (& py -3 -c \"import sys; print(sys.executable)\" 2>$null | Select-Object -First 1)\n"
                "  if ($cand -and (Test-Path $cand)) { $py = $cand.Trim() }\n"
                "}\n"
                "if (-not $py) { throw 'Python 3.9+ not found in PATH. Install Python 3.10+ first.' }\n"
                "Start-Process -FilePath $py -ArgumentList @('-u', $script) -RedirectStandardError $log -WindowStyle Minimized\n"
                "$ready = $false\n"
                "for ($i = 0; $i -lt 8; $i++) {\n"
                "  Start-Sleep -Seconds 1\n"
                "  try { $h = Invoke-RestMethod 'http://127.0.0.1:4190/health' -TimeoutSec 2; if ($h.ok) { Write-Host \"TorchCode Local Companion ready (v$($h.version)) on http://127.0.0.1:4190\" -ForegroundColor Green; $ready = $true; break } } catch {}\n"
                "}\n"
                "if (-not $ready) {\n"
                "  Write-Host 'Local Companion did not respond on http://127.0.0.1:4190. Diagnostics:' -ForegroundColor Red\n"
                "  if (Test-Path $log) { Get-Content $log -Tail 20 }\n"
                "  throw 'Failed to start torchcode_local.py.'\n"
                "}\n"
            )
            return Response(
                content=body.encode("utf-8"),
                media_type="text/plain; charset=utf-8",
                headers={"Content-Disposition": 'attachment; filename="connect-torchcode-local.ps1"'},
            )
        if kind == "sh":
            body = (
                "#!/usr/bin/env bash\n"
                "set -euo pipefail\n"
                "mkdir -p \"$HOME/.torchcode\"\n"
                "if curl -fsS --noproxy '*' --max-time 2 http://127.0.0.1:4190/health >/dev/null 2>&1; then\n"
                "  echo 'TorchCode Local Companion is already running on http://127.0.0.1:4190'\n"
                "  exit 0\n"
                "fi\n"
                f"curl -fsSL '{script_url}' -o \"$HOME/.torchcode/torchcode_local.py\"\n"
                "nohup python3 -u \"$HOME/.torchcode/torchcode_local.py\" >/tmp/torchcode-local.log 2>&1 &\n"
                "for i in 1 2 3 4 5 6; do\n"
                "  if curl -fsS --noproxy '*' --max-time 2 http://127.0.0.1:4190/health >/dev/null 2>&1; then\n"
                "    echo 'TorchCode Local Companion connected on http://127.0.0.1:4190'\n"
                "    exit 0\n"
                "  fi\n"
                "  sleep 1\n"
                "done\n"
                "echo 'ERROR: Local Companion failed to start. Log:'\n"
                "tail -n 20 /tmp/torchcode-local.log || true\n"
                "exit 1\n"
            )
            return Response(
                content=body.encode("utf-8"),
                media_type="text/x-shellscript; charset=utf-8",
                headers={"Content-Disposition": 'attachment; filename="connect-torchcode-local.sh"'},
            )
        # Default: Windows double-click .bat launcher
        # Pure ASCII, no broken cmd /c \" escaping, skips WindowsApps stub, verifies /health bypassing proxy, pauses on failure.
        body = (
            "@echo off\r\n"
            "setlocal EnableDelayedExpansion\r\n"
            "chcp 65001 >nul 2>&1\r\n"
            "echo [TorchCode] Checking Local Companion (http://127.0.0.1:4190)...\r\n"
            "curl.exe -fsS --noproxy \"*\" --max-time 2 \"http://127.0.0.1:4190/health\" >nul 2>&1\r\n"
            "if not errorlevel 1 (\r\n"
            "  echo [TorchCode] Local Companion is ALREADY running on http://127.0.0.1:4190.\r\n"
            "  echo [TorchCode] Return to your browser tab - it will auto-connect.\r\n"
            "  timeout /t 3 >nul\r\n"
            "  exit /b 0\r\n"
            ")\r\n"
            "set \"TC_DIR=%USERPROFILE%\\.torchcode\"\r\n"
            "set \"TC_SCRIPT=%TC_DIR%\\torchcode_local.py\"\r\n"
            "set \"TC_TMP=%TC_DIR%\\torchcode_local.py.tmp\"\r\n"
            "if not exist \"%TC_DIR%\" mkdir \"%TC_DIR%\"\r\n"
            "echo [TorchCode] Downloading latest torchcode_local.py...\r\n"
            f"curl.exe -fsSL \"{script_url}\" -o \"%TC_TMP%\"\r\n"
            "if errorlevel 1 (\r\n"
            f"  powershell -NoProfile -Command \"Invoke-WebRequest -UseBasicParsing -Uri '{script_url}' -OutFile '%TC_TMP%'\"\r\n"
            ")\r\n"
            "if exist \"%TC_TMP%\" (\r\n"
            "  move /y \"%TC_TMP%\" \"%TC_SCRIPT%\" >nul\r\n"
            ")\r\n"
            "if not exist \"%TC_SCRIPT%\" (\r\n"
            "  echo [TorchCode] ERROR: Failed to download torchcode_local.py from server.\r\n"
            "  pause\r\n"
            "  exit /b 1\r\n"
            ")\r\n"
            "set \"PY_EXE=\"\r\n"
            "for /f \"delims=\" %%P in ('where python 2^>nul') do (\r\n"
            "  if not defined PY_EXE (\r\n"
            "    echo \"%%P\" | findstr /i \"WindowsApps\" >nul || (\r\n"
            "      \"%%P\" -c \"import sys; sys.exit(0 if sys.version_info >= (3, 9) else 1)\" >nul 2>&1 && set \"PY_EXE=%%P\"\r\n"
            "    )\r\n"
            "  )\r\n"
            ")\r\n"
            "if not defined PY_EXE (\r\n"
            "  for /f \"delims=\" %%P in ('py -3 -c \"import sys; print(sys.executable)\" 2^>nul') do (\r\n"
            "    if not defined PY_EXE set \"PY_EXE=%%P\"\r\n"
            "  )\r\n"
            ")\r\n"
            "if not defined PY_EXE (\r\n"
            "  for /f \"delims=\" %%P in ('where python3 2^>nul') do (\r\n"
            "    if not defined PY_EXE (\r\n"
            "      echo \"%%P\" | findstr /i \"WindowsApps\" >nul || (\r\n"
            "        \"%%P\" -c \"import sys; sys.exit(0 if sys.version_info >= (3, 9) else 1)\" >nul 2>&1 && set \"PY_EXE=%%P\"\r\n"
            "      )\r\n"
            "    )\r\n"
            "  )\r\n"
            ")\r\n"
            "if not defined PY_EXE (\r\n"
            "  echo [TorchCode] ERROR: No working Python 3.9+ found in PATH ^(WindowsApps stub ignored^).\r\n"
            "  echo [TorchCode] Please install Python 3.10+ from https://www.python.org/downloads/ first.\r\n"
            "  pause\r\n"
            "  exit /b 1\r\n"
            ")\r\n"
            "echo [TorchCode] Launching with: !PY_EXE!\r\n"
            "start \"TorchCode Local Companion\" /min \"!PY_EXE!\" -u \"%TC_SCRIPT%\"\r\n"
            "set \"TC_READY=0\"\r\n"
            "for /L %%I in (1,1,8) do (\r\n"
            "  if \"!TC_READY!\"==\"0\" (\r\n"
            "    curl.exe -fsS --noproxy \"*\" --max-time 2 \"http://127.0.0.1:4190/health\" >nul 2>&1 && set \"TC_READY=1\"\r\n"
            "    if \"!TC_READY!\"==\"0\" timeout /t 1 /nobreak >nul\r\n"
            "  )\r\n"
            ")\r\n"
            "if \"!TC_READY!\"==\"1\" (\r\n"
            "  echo [TorchCode] Connected. Local Companion is live on http://127.0.0.1:4190\r\n"
            "  echo [TorchCode] Keep the minimized \"TorchCode Local Companion\" window open, then return to browser.\r\n"
            "  timeout /t 3 >nul\r\n"
            "  exit /b 0\r\n"
            ")\r\n"
            "echo [TorchCode] ERROR: Local Companion did not respond on http://127.0.0.1:4190.\r\n"
            "echo [TorchCode] Running directly in foreground to show diagnostic error:\r\n"
            "\"!PY_EXE!\" -u \"%TC_SCRIPT%\"\r\n"
            "pause\r\n"
            "exit /b 1\r\n"
        )
        return Response(
            content=body.encode("ascii"),
            media_type="application/x-bat; charset=utf-8",
            headers={"Content-Disposition": 'attachment; filename="connect-torchcode-local.bat"'},
        )

    @application.get("/api/agent/manifest")
    def agent_manifest():
        return {
            "schema_version": "torchcode-agent-manifest/v1",
            "name": "TorchCode",
            "api_version": API_VERSION,
            "llms_txt": "/llms.txt",
            "routes": {
                "home": "/",
                "problems": "/problems",
                "study_plans": "/study-plans",
                "projects": "/projects",
                "documents": "/documents",
                "architecture": "/architecture",
                "wishlist": "/wishlist",
                "wish_review": "/wish-review",
            },
            "endpoints": {
                "health": "/api/health",
                "library": "/api/library?view=search",
                "wishes": "/api/wishes",
                "wish_review": WISH_REVIEW_PATH,
                "problem_import_format": "/problem-import/format.md",
                "evidence_architecture": "/evidence/architecture-map.json",
            },
            "capabilities": [
                "problem_pack_json_import",
                "wish_pool_batch_claim",
                "wish_pool_read_only_review_grants",
                "wish_pool_human_feel_feedback",
                "pc_bound_bearer_token_auth",
                "local_companion_runner",
                "bilingual_zh_en_ui",
            ],
            "wish_review_access": {
                "method": "GET",
                "endpoint": WISH_REVIEW_PATH,
                "api_key_header": "X-API-Key",
                "supports_bearer": True,
                "read_only": True,
                "scope": "all_non_draft_newest_first",
            },
            "local_companion": {
                "command": "python scripts/torchcode_local.py",
                "url": "http://127.0.0.1:4190",
            },
            "wish_pool_cli": {
                "auth": "python scripts/wish.py auth --url <url> --token <token>",
                "claim": "python scripts/wish.py next --model <model>",
                "done": "python scripts/wish.py done <id> --merged --note <summary>",
                "block": "python scripts/wish.py block <id> <reason>",
            },
        }

    standards_audit_cache = {"at": 0.0, "owner": None, "public": None}

    @application.get("/api/standards/live")
    def live_standards(request: Request):
        import time as _time
        from scripts.audit_live_standards import audit_database
        account = getattr(request.state, "account", None)
        is_owner = account is None or account.role == "owner"
        now = _time.monotonic()
        if now - standards_audit_cache["at"] > 30.0 or standards_audit_cache["owner"] is None:
            full = audit_database(store.path, disk_path=store.path.parent)
            public_ids = {"library-category-coverage", "db-rpo", "db-rto"}
            public_checks = [item for item in full["checks"] if item["standard_id"] in public_ids]
            standards_audit_cache["owner"] = full
            standards_audit_cache["public"] = {
                "audited_at": full["audited_at"],
                "window_days": full["window_days"],
                "summary": {
                    "total_checks": len(public_checks),
                    "pass": sum(1 for item in public_checks if item["status"] == "PASS"),
                    "warn": sum(1 for item in public_checks if item["status"] == "WARN"),
                    "fail": sum(1 for item in public_checks if item["status"] == "FAIL"),
                    "tracked_or_unmeasured": sum(1 for item in public_checks if item["status"] in {"TRACKED", "UNMEASURED"}),
                },
                "checks": public_checks,
                "priority_queue": [
                    item for item in full["priority_queue"] if item["standard_id"] in public_ids
                ],
            }
            standards_audit_cache["at"] = now
        return standards_audit_cache["owner"] if is_owner else standards_audit_cache["public"]

    @application.post('/api/images', status_code=201)
    async def upload_image(request: Request):
        content = bytearray()
        async for chunk in request.stream():
            content.extend(chunk)
            if len(content) > MAX_IMAGE_BYTES:
                raise HTTPException(status_code=413, detail='单张图片不能超过 10 MB。')
        return {'url': workspace().save_image(bytes(content))}

    @application.post('/api/images/compact')
    def compact_markdown(request: MarkdownInput):
        return {'markdown': workspace().compact_markdown(request.markdown)}

    @application.get('/api/images/{image_id}')
    def get_image(image_id: str):
        row = workspace().get_image(image_id) if IMAGE_ID.fullmatch(image_id) else None
        if row is None:
            raise HTTPException(status_code=404, detail='图片不存在')
        return Response(content=row['content'], media_type=row['content_type'],
                        headers={'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff'})

    library_response_cache = {}
    task_response_cache = {}
    max_library_cache_entries = 16
    max_task_cache_entries = 64

    @application.get("/api/library")
    def get_library(view: Literal["search", "compact"] = "search"):
        active_store = workspace()
        cache_key = (active_store.cache_token(), view)
        cached = library_response_cache.get(cache_key)
        if cached is not None:
            return Response(content=cached, media_type="application/json")
        snapshot = active_store.list_snapshot(view)
        payload = {"database_id": snapshot["database_id"], "api_version": API_VERSION, "categories": snapshot["categories"],
                   "tasks": library_summaries(snapshot, TASKS, templates, view), "study_plans": snapshot["study_plans"],
                   "learning_reviews": snapshot["learning_reviews"]}
        encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        if len(library_response_cache) >= max_library_cache_entries:
            library_response_cache.clear()
        library_response_cache[cache_key] = encoded
        return Response(content=encoded, media_type="application/json")

    @application.post("/api/study-plans", status_code=201)
    def create_plan(body: StudyPlanInput):
        return workspace().save_study_plan(body.model_dump(), set(TASKS))

    @application.put("/api/study-plans/{identifier}")
    def update_plan(identifier: str, body: StudyPlanInput):
        return workspace().save_study_plan(body.model_dump(exclude={"category"} - body.model_fields_set), set(TASKS), identifier)

    @application.delete("/api/study-plans/{identifier}", status_code=204)
    def delete_plan(identifier: str):
        workspace().delete_study_plan(identifier)

    @application.get("/api/tasks")
    def list_tasks():
        return library_summaries(workspace().list_snapshot(), TASKS, templates, "search")

    @application.get("/api/problem-import/schema")
    def problem_import_schema():
        return ProblemPack.model_json_schema()

    @application.post("/api/problem-import")
    async def import_problems(
        request: Request,
        apply: bool = False,
        replace: bool = False,
        replace_keys: str = "",
        replace_targets: str = "",
    ):
        raw = bytearray()
        async for chunk in request.stream():
            if len(raw) + len(chunk) > MAX_IMPORT_BYTES:
                raise HTTPException(status_code=413, detail="题目文件不能超过 5 MB")
            raw.extend(chunk)
        payload_bytes = bytes(raw.removeprefix(b"\xef\xbb\xbf"))
        parsed_replace_keys = [key.strip() for key in replace_keys.split(",") if key.strip()]
        parsed_replace_targets = {}
        for pair in replace_targets.split(","):
            if ":" in pair:
                key, target_id = pair.split(":", 1)
                if key.strip() and target_id.strip():
                    parsed_replace_targets[key.strip()] = target_id.strip()
        try:
            raw_text = payload_bytes.decode("utf-8")
        except UnicodeDecodeError as error:
            raise HTTPException(status_code=422, detail=f"文件不是有效的 UTF-8 文本：{error}") from error
        try:
            decoded_obj, auto_repairs = parse_llm_json_with_diagnostics(raw_text)
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        is_patch_pack = isinstance(decoded_obj, dict) and (
            decoded_obj.get("format") == "torchcode-problem-patch"
            or ("patches" in decoded_obj and "problems" not in decoded_obj)
        )
        if is_patch_pack:
            try:
                patch_pack = ProblemPatchPack.model_validate(decoded_obj)
            except ValidationError as error:
                issues = error.errors(include_url=False, include_context=False, include_input=False)
                raise HTTPException(status_code=422, detail=issues) from error
            try:
                patch_result = await run_in_threadpool(
                    workspace().apply_problem_patches,
                    patch_pack.model_dump(),
                    apply,
                    replace_targets=parsed_replace_targets,
                )
                if auto_repairs and isinstance(patch_result, dict):
                    patch_result["auto_repairs"] = auto_repairs
                return patch_result
            except ValueError as error:
                raise HTTPException(status_code=422, detail=str(error)) from error
        try:
            pack = ProblemPack.model_validate(decoded_obj)
        except ValidationError as error:
            issues = error.errors(include_url=False, include_context=False, include_input=False)
            raise HTTPException(status_code=422, detail=issues) from error
        import_result = await run_in_threadpool(
            workspace().import_problem_pack,
            pack.model_dump(),
            apply,
            replace=replace,
            replace_keys=parsed_replace_keys,
            replace_targets=parsed_replace_targets,
        )
        if auto_repairs and isinstance(import_result, dict):
            import_result["auto_repairs"] = auto_repairs
        return import_result

    @application.post("/api/tasks", status_code=201)
    def create_task(request: TaskInput):
        created = task_details(workspace().create_task(request.model_dump()))
        return created

    @application.get("/api/tasks/{task_id}")
    def get_task(task_id: str, request: Request, record_open: bool = True):
        account = getattr(request.state, "account", None)
        should_record = record_open and (account is None or account.role != "guest")
        if not should_record:
            active_store = workspace()
            cache_key = (active_store.cache_token(), task_id)
            cached = task_response_cache.get(cache_key)
            if cached is not None:
                return Response(content=cached, media_type="application/json")
            payload = task_details(task_id, record_open=False)
            encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            if len(task_response_cache) >= max_task_cache_entries:
                task_response_cache.clear()
            task_response_cache[cache_key] = encoded
            return Response(content=encoded, media_type="application/json")
        return task_details(task_id, record_open=True)

    @application.post("/api/tasks/{task_id}/opened")
    def mark_task_opened(task_id: str, request: Request):
        account = getattr(request.state, "account", None)
        if account is not None and account.role == "guest":
            return {"last_opened_at": None}
        if task_id not in TASKS and not workspace().has_task(task_id):
            raise HTTPException(status_code=404, detail="题目不存在，可能已被删除")
        workspace().record_opened(task_id)
        return {"last_opened_at": datetime.now(timezone.utc).isoformat(timespec="milliseconds")}

    @application.put("/api/tasks/{task_id}")
    def update_task(task_id: str, request: TaskInput):
        if task_details(task_id)["source"] != "custom":
            raise HTTPException(status_code=400, detail="内置题目内容由判题引擎维护，可以调整分类或添加个人解法")
        excluded_fields = {"solution", "title_en", "description_en", "solution_en"} - request.model_fields_set
        workspace().update_task(task_id, request.model_dump(exclude=excluded_fields))
        return task_details(task_id)

    @application.delete("/api/tasks/{task_id}")
    def delete_task(task_id: str):
        workspace().delete_task(task_id)
        return {"deleted": True}

    @application.put("/api/tasks/{task_id}/categories")
    def assign_categories(task_id: str, request: CategorySelection):
        task_details(task_id)
        workspace().assign_categories(task_id, request.category_ids)
        return {"saved": True}

    @application.put("/api/tasks/{task_id}/tests")
    def save_test_cases(task_id: str, request: TestCaseSuite):
        if task_details(task_id)["source"] != "custom":
            raise HTTPException(status_code=400, detail="内置题目使用原有测试用例；自建问题可以编辑测试用例")
        try:
            workspace().save_test_cases(task_id, [test.model_dump() for test in request.test_cases], request.expected_revision)
        except TestCasesConflictError as error:
            raise HTTPException(status_code=409, detail=str(error)) from error
        return task_details(task_id)

    @application.patch("/api/tasks/{task_id}/progress")
    def update_progress(task_id: str, request: ProgressChange, http_request: Request):
        is_builtin = task_id in TASKS
        if not is_builtin and not workspace().has_task(task_id):
            raise HTTPException(status_code=404, detail="题目不存在，可能已被删除")
        changes = request.model_dump(exclude_unset=True)
        account = getattr(http_request.state, "account", None)
        if is_builtin and changes.get("status") == "solved" and (account is None or account.role == "owner"):
            raise HTTPException(status_code=400, detail="内置题目通过运行测试标记完成")
        if "draft_updated_at" in changes:
            changes["draft_updated_at"] = (request.draft_updated_at.astimezone(timezone.utc).isoformat(timespec="milliseconds")
                                            if request.draft_updated_at else timestamp())
        return workspace().update_progress(task_id, changes)

    @application.post("/api/tasks/{task_id}/review")
    def save_review(task_id: str, request: ReviewInput):
        if task_id not in TASKS and not workspace().has_task(task_id):
            raise HTTPException(status_code=404, detail="题目不存在，可能已被删除")
        try:
            return record_review(workspace(), task_id, request)
        except ReviewConflictError as error:
            raise HTTPException(status_code=409, detail=str(error)) from error

    def _record_run_event(task_id: str, result: dict) -> None:
        if result.get("mode") == "run":
            return
        success = bool(result.get("success"))
        err_kind = ""
        if not success:
            raw = str(result.get("error") or "")
            if not raw:
                for case in result.get("tests") or []:
                    if not case.get("passed"):
                        raw = str(case.get("error_msg") or case.get("error_traceback") or "AssertionError")
                        break
            for label in ("Shape", "SyntaxError", "TypeError", "ValueError", "RuntimeError", "IndexError", "KeyError", "NameError", "Timeout", "AssertionError"):
                if label.lower() in raw.lower():
                    err_kind = "ShapeMismatch" if label == "Shape" else label
                    break
            if not err_kind:
                err_kind = "AssertionError"
        try:
            workspace().record_learning_event(
                "run_pass" if success else "run_fail",
                task_id,
                err_kind,
                int(result.get("total_time_ms") or 0),
            )
        except Exception:
            pass

    @application.post("/api/submit/{task_id}")
    def submit_code(task_id: str, request: SubmitRequest, http_request: Request):
        account = getattr(http_request.state, "account", None)
        is_guest = account is not None and account.role == "guest"
        task = task_details(task_id)
        if is_guest:
            visitor_id = http_request.headers.get("x-torchcode-demo-visitor", "").strip()
            with demo_hub.run_slot(visitor_id):
                if task["source"] == "custom":
                    result = run_custom_code(request.code, task["test_cases"], timeout_seconds=12)
                else:
                    result = execute_code(task_id, request.code, timeout_seconds=12)
            result["environment"] = {"id": "demo-sandbox", "name": "Demo CPU Sandbox"}
            result["demo_ephemeral"] = True
            return result
        if task["source"] == "custom":
            if request.tests_revision is not None and request.tests_revision != task["tests_revision"]:
                raise HTTPException(status_code=409, detail="测试用例已更新，请刷新后重新运行")
            with environments.lease() as (environment, command):
                result = run_custom_code(request.code, task["test_cases"], **({"command_prefix": command} if command else {}))
            result["environment"] = {"id": environment["id"], "name": environment["name"]}
            status = "solved" if result.get("mode") == "tests" and result.get("success") else "attempted"
            if status == "solved" or task["progress"]["status"] != "solved":
                try:
                    result["progress"] = store.update_progress(task_id, {"status": status}, "tests", task["tests_revision"])
                except TestCasesConflictError:
                    result["warning"] = "运行期间测试用例已修改。本次结果对应旧用例，未更新完成状态，请重新运行。"
            _record_run_event(task_id, result)
            return result
        with environments.lease() as (environment, command):
            result = execute_code(task_id, request.code, **({"command_prefix": command} if command else {}))
        result["environment"] = {"id": environment["id"], "name": environment["name"]}
        if result.get("success"):
            result["progress"] = store.update_progress(task_id, {"status": "solved"}, "tests")
        if not result.get("success") and task["progress"]["status"] != "solved":
            result["progress"] = store.update_progress(task_id, {"status": "attempted"}, "tests")
        _record_run_event(task_id, result)
        return result

    @application.get("/api/categories/export")
    def export_categories():
        return workspace().export_categories_snapshot(TASKS)

    @application.post("/api/categories/plan")
    def apply_category_plan(request: CategoryPlan, apply: bool = False):
        return workspace().apply_category_plan(request.model_dump(), set(TASKS), apply)

    @application.post("/api/categories", status_code=201)
    def create_category(request: CategoryInput):
        category_id = workspace().create_category(
            request.name,
            parent_id=request.parent_id,
            kind=request.kind or ("topic" if request.parent_id else "domain"),
            name_zh=request.name_zh,
            name_en=request.name_en,
        )
        return next(category for category in workspace().list_snapshot("compact")["categories"] if category["id"] == category_id)

    @application.put("/api/categories/order")
    def reorder_categories(request: CategoryOrder):
        workspace().reorder_categories(request.category_ids)
        return {"saved": True}

    @application.put("/api/categories/{category_id}")
    def rename_category(category_id: str, request: CategoryInput):
        fields_set = request.model_fields_set
        workspace().rename_category(
            category_id,
            request.name,
            request.name_zh,
            request.name_en,
            parent_id=request.parent_id if "parent_id" in fields_set else "UNSET",
            kind=request.kind if "kind" in fields_set else "UNSET",
        )
        return {"saved": True}

    @application.delete("/api/categories/{category_id}")
    def delete_category(category_id: str):
        workspace().delete_category(category_id)
        return {"deleted": True}

    @application.post("/api/categories/{category_id}/merge")
    def merge_category(category_id: str, request: MergeCategory):
        workspace().delete_category(category_id, request.target_id)
        return {"merged": True}

    @application.post("/api/library/migrate")
    def migrate_legacy(request: LegacyRecords):
        known_ids = set(TASKS) | {task["id"] for task in store.list_snapshot("compact")["custom_tasks"]}
        return {"migrated": store.migrate_legacy(set(request.solved_ids), request.drafts, known_ids)}

    @application.get("/api/library/backup")
    def export_backup():
        backup = workspace().export_backup()
        backup["task_ids"] = list(TASKS) + [task["id"] for task in backup["custom_tasks"]]
        return backup

    @application.post("/api/library/backup")
    def export_selected_backup(request: BackupExportRequest):
        if request.task_ids is not None and not request.task_ids:
            raise HTTPException(status_code=422, detail="请至少选择一道要导出的题目")
        backup = workspace().export_backup(request.task_ids)
        all_known = list(TASKS) + [task["id"] for task in backup["custom_tasks"]]
        if request.task_ids is None:
            backup["task_ids"] = all_known
            return backup
        selected = set(request.task_ids)
        backup["task_ids"] = [task_id for task_id in all_known if task_id in selected]
        return backup

    @application.post("/api/library/export-pack")
    def export_selected_pack(request: BackupExportRequest):
        if not request.task_ids:
            raise HTTPException(status_code=422, detail="请至少选择一道要导出的自建题目")
        return workspace().export_problem_pack(request.task_ids)

    @application.post("/api/library/export-project")
    def export_local_project(request: ProjectExportRequest):
        current = workspace()
        plan = None
        if request.study_plan_id:
            plan = current.get_study_plan(request.study_plan_id)
            if plan is None:
                raise HTTPException(status_code=404, detail="题集不存在")
        try:
            filename, payload = build_project_zip(
                request,
                task_reader=lambda task_id: task_details(task_id, record_open=False),
                study_plan=plan,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        return Response(
            content=payload,
            media_type="application/zip",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    @application.get("/api/projects")
    def list_projects():
        current = workspace()
        projects = current.list_projects()
        # Batch-load lightweight task summaries (builtin + custom + progress) in one compact query instead of N+1 task_details reads.
        task_by_id = {t["id"]: t for t in library_summaries(current.list_snapshot("compact"), TASKS, templates, "compact")}
        enriched = []
        for project in projects:
            solved = 0
            drafted = 0
            modules_view = []
            for mod in project.get("modules", []):
                tid = mod.get("task_id", "")
                detail = task_by_id.get(tid)
                if detail is None:
                    modules_view.append({**mod, "title": mod.get("role") or tid, "status": "missing", "has_draft": False})
                    continue
                prog = detail.get("progress") or {}
                has_draft = bool(prog.get("draft_updated_at"))
                if prog.get("status") == "solved":
                    solved += 1
                if has_draft:
                    drafted += 1
                modules_view.append({
                    **mod,
                    "title": detail.get("title") or tid,
                    "title_en": detail.get("title_en") or "",
                    "status": prog.get("status") or "todo",
                    "has_draft": has_draft,
                })
            enriched.append({
                **project,
                "modules": modules_view,
                "module_count": len(modules_view),
                "solved_count": solved,
                "draft_count": drafted,
            })
        return JSONResponse(
            {"projects": enriched, "categories": current.list_project_categories()},
            headers={"Cache-Control": "private, no-store"},
        )

    @application.post("/api/projects/categories", status_code=201)
    def create_project_category(request: ProjectCategoryCreate):
        return workspace().create_project_category(request.name_zh, request.name_en, request.parent_id)

    @application.delete("/api/projects/categories/{category_id}")
    def delete_project_category(category_id: str):
        if not workspace().delete_project_category(category_id):
            raise HTTPException(status_code=404, detail="项目分类不存在")
        return {"deleted": True}

    @application.post("/api/projects/prompt-bundle")
    def generate_project_prompt_bundle(request: ProjectExportRequest):
        current = workspace()
        existing_project = current.get_project(request.project_id) if request.project_id else None
        categories = current.list_snapshot().get("categories", [])
        by_id = {c["id"]: c for c in categories}
        hints: list[str] = []
        for c in categories:
            kind = c.get("kind") or ("topic" if c.get("parent_id") else "domain")
            if kind == "track":
                continue
            if kind == "topic" and c.get("parent_id") in by_id:
                parent_name = by_id[c["parent_id"]].get("name_zh") or by_id[c["parent_id"]].get("name") or ""
                child_name = c.get("name_zh") or c.get("name") or ""
                if parent_name and child_name:
                    hints.append(f"{parent_name}/{child_name}")
            elif kind == "domain":
                d_name = c.get("name_zh") or c.get("name") or ""
                if d_name:
                    hints.append(d_name)

        source_name = ""
        source_parts: list[str] = []
        if request.document_id:
            doc_name, doc_text = read_document_text(current, request.document_id, limit=60_000)
            source_name = doc_name
            if doc_text.strip():
                source_parts.append(doc_text.strip())
        if request.source_content.strip():
            if source_parts:
                source_parts.append("---\n用户补充说明 / 选段重点：\n" + request.source_content.strip())
            else:
                source_parts.append(request.source_content.strip())
        combined_source = "\n\n".join(source_parts)

        if existing_project is not None:
            plan = None
            if request.study_plan_id:
                plan = current.get_study_plan(request.study_plan_id)
                if plan is None:
                    raise HTTPException(status_code=404, detail="题集不存在")
            try:
                return build_web_ai_prompt_bundle(
                    request,
                    task_reader=lambda task_id: task_details(task_id, record_open=False),
                    study_plan=plan,
                    existing_project=existing_project,
                    category_hints=hints,
                    source_text=combined_source,
                    source_name=source_name,
                )
            except ValueError as exc:
                raise HTTPException(status_code=422, detail=str(exc)) from exc

        if request.mode == "from_content":
            try:
                return build_content_project_prompt_bundle(
                    request,
                    source_text=combined_source,
                    source_name=source_name,
                    category_hints=hints,
                    existing_project=None,
                    task_reader=lambda task_id: task_details(task_id, record_open=False),
                )
            except ValueError as exc:
                raise HTTPException(status_code=422, detail=str(exc)) from exc

        plan = None
        if request.study_plan_id:
            plan = current.get_study_plan(request.study_plan_id)
            if plan is None:
                raise HTTPException(status_code=404, detail="题集不存在")
        try:
            return build_web_ai_prompt_bundle(
                request,
                task_reader=lambda task_id: task_details(task_id, record_open=False),
                study_plan=plan,
                existing_project=None,
                category_hints=hints,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @application.post("/api/projects/plan")
    def preview_or_save_project_plan(request: ProjectPlanRawRequest, apply: bool = False):
        current = workspace()
        try:
            raw_obj, auto_repairs = parse_llm_json_with_diagnostics(request.raw_text)
            if request.project_id and not raw_obj.get("project_id"):
                raw_obj["project_id"] = request.project_id
            if request.study_plan_id and not raw_obj.get("study_plan_id"):
                raw_obj["study_plan_id"] = request.study_plan_id
            target_project_id = str(raw_obj.get("project_id") or "").strip() or None
            existing_project = current.get_project(target_project_id) if target_project_id else None
            merged_obj, patch_summary = merge_project_patch(raw_obj, existing_project)
            plan = ProjectPlanInput.model_validate(merged_obj)

            problem_pack_payload: dict | None = None
            problem_preview_report: dict | None = None
            pending_tasks: dict[str, dict] = {}
            new_problem_summaries: list[dict] = []

            if plan.problems:
                pack_input = {
                    "format": "torchcode-problems",
                    "version": 1,
                    "problems": plan.problems,
                }
                if plan.study_plan:
                    pack_input["study_plan"] = plan.study_plan
                validated_pack = ProblemPack.model_validate(pack_input)
                problem_pack_payload = validated_pack.model_dump()
                problem_preview_report = current.import_problem_pack(problem_pack_payload, apply=False)
                for prob in problem_pack_payload["problems"]:
                    key = prob["key"]
                    tid = imported_task_id(key)
                    virtual_task = {
                        "id": tid,
                        "title": prob["title"],
                        "title_en": prob.get("title_en") or "",
                        "description": prob.get("description") or "",
                        "description_en": prob.get("description_en") or "",
                        "initial_code": prob.get("initial_code") or "",
                        "solution": prob.get("solution") or "",
                        "solution_en": prob.get("solution_en") or "",
                        "difficulty": prob.get("difficulty") or "",
                        "progress": empty_progress(),
                        "source": "custom",
                    }
                    pending_tasks[key] = virtual_task
                    pending_tasks[tid] = virtual_task
                    new_problem_summaries.append({
                        "key": key,
                        "task_id": tid,
                        "title": prob["title"],
                        "title_en": prob.get("title_en") or "",
                        "difficulty": prob.get("difficulty") or "",
                        "quality": inspect_problem_quality(prob),
                    })

            validated = validate_project_plan(
                plan,
                task_reader=lambda task_id: task_details(task_id, record_open=False),
                pending_tasks=pending_tasks,
            )
        except (ValueError, ValidationError) as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

        preview_payload = {
            **validated["preview"],
            "auto_repairs": auto_repairs,
            "patch_summary": patch_summary if patch_summary.get("is_patch") else None,
            "new_problems": new_problem_summaries,
            "problem_import": problem_preview_report,
            "quality_summary": summarize_pack_quality(new_problem_summaries, context="project") if new_problem_summaries else None,
        }
        if not apply:
            return {"applied": False, "preview": preview_payload}

        applied_import = None
        if problem_pack_payload is not None:
            applied_import = current.import_problem_pack(problem_pack_payload, apply=True)

        values = dict(validated["values"])
        if applied_import and applied_import.get("study_plan") and not values.get("study_plan_id"):
            values["study_plan_id"] = applied_import["study_plan"].get("id")
        if request.data_mode is not None:
            values["data_mode"] = request.data_mode
        if request.data_dir is not None:
            values["data_dir"] = request.data_dir.strip()
        if request.data_clips is not None:
            values["data_clips"] = [c.model_dump() for c in request.data_clips]
        if request.local_python is not None:
            values["local_python"] = request.local_python.strip()
        if request.external_source_dir is not None:
            values["external_source_dir"] = request.external_source_dir.strip()
        if request.category_id is not None:
            values["category_id"] = request.category_id.strip() or None
        saved = current.save_project(values, identifier=plan.project_id)
        return {
            "applied": True,
            "project": saved,
            "preview": {**preview_payload, "problem_import": applied_import or problem_preview_report},
            "problem_import": applied_import,
        }

    @application.patch("/api/projects/{project_id}")
    def patch_saved_project(project_id: str, request: ProjectSettingsPatchRequest):
        updated = workspace().update_project_settings(
            project_id,
            local_python=request.local_python.strip() if request.local_python is not None else None,
            external_source_dir=request.external_source_dir.strip() if request.external_source_dir is not None else None,
            data_mode=request.data_mode,
            data_dir=request.data_dir.strip() if request.data_dir is not None else None,
            data_clips=[c.model_dump() for c in request.data_clips] if request.data_clips is not None else None,
            category_id=(request.category_id.strip() or None) if "category_id" in request.model_fields_set and request.category_id is not None else None,
            set_category="category_id" in request.model_fields_set,
        )
        if updated is None:
            raise HTTPException(status_code=404, detail="项目不存在")
        return {"project": updated}

    @application.post("/api/projects/{project_id}/export")
    def export_saved_project(project_id: str, request: SavedProjectExportRequest | None = None):
        project = workspace().get_project(project_id)
        if project is None:
            raise HTTPException(status_code=404, detail="项目不存在")
        try:
            filename, payload = build_saved_project_zip(
                project,
                task_reader=lambda task_id: task_details(task_id, record_open=False),
                code_source=request.code_source if request else None,
                env_mode=request.env_mode if request else None,
                local_python=request.local_python if request else "",
                data_path=request.data_path if request else "",
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        return Response(
            content=payload,
            media_type="application/zip",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    @application.delete("/api/projects/{project_id}/modules/{task_id}")
    def remove_saved_project_module(project_id: str, task_id: str):
        try:
            result = workspace().remove_project_module(project_id, task_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc.args[0]) if exc.args else "模块不存在") from exc
        if result is None:
            raise HTTPException(status_code=404, detail="项目不存在")
        project, removed = result
        return {"project": project, "removed": removed, "dangling_refs": find_dangling_module_refs(project)}

    @application.delete("/api/projects/{project_id}")
    def delete_saved_project(project_id: str):
        if not workspace().delete_project(project_id):
            raise HTTPException(status_code=404, detail="项目不存在")
        return {"deleted": True}

    @application.post("/api/library/restore")
    def import_backup(request: Backup, overwrite_existing: bool = True, include_progress: bool = True):
        return workspace().import_backup(
            request.model_dump(),
            set(TASKS),
            overwrite_existing=overwrite_existing,
            include_progress=include_progress,
        )

    return application


app = create_app()
