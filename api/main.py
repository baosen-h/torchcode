from __future__ import annotations

import os
import re
import sqlite3
import sys
from contextlib import asynccontextmanager
from contextvars import ContextVar
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator
from starlette.concurrency import run_in_threadpool

sys.path.append(str(Path(__file__).resolve().parent.parent))

from api.auth import AccountStore, add_authentication, configured_origin
from api.custom_runner import run_custom_code, run_builtin_code as execute_code
from api.environments import EnvironmentManager, EnvironmentBusyError
from api.environment_routes import create_environment_router
from api.library import LibraryStore, TestCasesConflictError, empty_progress, timestamp
from api.parser import get_all_templates
from api.problem_agent import create_problem_agent, initialize_problem_agent
from api.images import IMAGE_ID, MAX_IMAGE_BYTES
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
    description: str = Field(default="", max_length=MAX_MARKDOWN_LENGTH)
    solution: str = Field(default="", max_length=MAX_MARKDOWN_LENGTH)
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


class CategoryInput(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    name_zh: str | None = Field(default=None, max_length=60)
    name_en: str | None = Field(default=None, max_length=60)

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
    categories: list[str] = Field(default_factory=list, max_length=100)
    test_cases: list[ImportTestCase] = Field(default_factory=list, max_length=50)

    @field_validator("categories")
    @classmethod
    def validate_categories(cls, values):
        names = {}
        for value in values:
            name = CategoryInput(name=value.strip()).name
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

    @model_validator(mode="after")
    def validate_keys(self):
        if len({problem.key for problem in self.problems}) != len(self.problems):
            raise ValueError("文件中的题目 key 不能重复")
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
    task_categories: list[BackupAssignment] = Field(max_length=100000)
    progress: dict[str, BackupProgress] = Field(max_length=10000)
    task_titles: dict[str, BackupTaskTitles] = Field(default_factory=dict, max_length=10000)

    @model_validator(mode="after")
    def validate_unique_ids(self):
        for values in (self.custom_tasks, self.categories):
            identifiers = [value.id for value in values]
            if len(identifiers) != len(set(identifiers)):
                raise ValueError("备份中包含重复 ID")
        names = [category.name.casefold() for category in self.categories]
        if len(names) != len(set(names)):
            raise ValueError("备份中包含重名分类")
        return self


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
    origin = configured_origin("TORCHCODE_AUTH_ORIGIN")
    guest_origin = configured_origin("TORCHCODE_GUEST_ORIGIN")
    if guest_origin and not origin:
        raise ValueError("TORCHCODE_GUEST_ORIGIN requires TORCHCODE_AUTH_ORIGIN")
    accounts = AccountStore(store.path.with_suffix(".accounts.db")) if origin else None
    current_workspace = ContextVar("current_workspace", default=store)
    workspace = current_workspace.get
    templates = get_all_templates()
    environments = environment_manager or EnvironmentManager(store.path.with_suffix(".runtime.json"))
    agent_router, mcp_sessions, mcp_app = create_problem_agent(
        store, ProblemPack, MAX_IMPORT_BYTES, {task_id: task["title"] for task_id, task in TASKS.items()},
    )

    @lru_cache(maxsize=128)
    def member_workspace(account_id):
        library = LibraryStore(store.path.with_suffix(".members") / (account_id + ".db"))
        if os.name != "nt":
            library.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            os.chmod(library.path.parent, 0o700)
        library.initialize(set(TASKS))
        if os.name != "nt":
            os.chmod(library.path, 0o600)
        return library

    @lru_cache(maxsize=1)
    @lru_cache(maxsize=1)
    def guest_workspace():
        library = LibraryStore(store.path.with_suffix(".guest.db"))
        library.initialize(set(TASKS))
        return library

    def workspace_for(account):
        if account.role == "guest":
            return guest_workspace()
        return store if account.role == "owner" else member_workspace(account.id)

    @asynccontextmanager
    async def lifespan(application):
        store.initialize(set(TASKS))
        initialize_problem_agent(store)
        if accounts is not None:
            accounts.initialize()
        try:
            async with mcp_sessions.run():
                yield
        finally:
            environments.close()

    application = FastAPI(title="TorchCode UI Backend", lifespan=lifespan,
                          **({"docs_url": None, "redoc_url": None, "openapi_url": None} if origin else {}))
    application.state.environments = environments
    application.include_router(create_environment_router(environments))
    application.include_router(agent_router)
    application.mount("/api/mcp", mcp_app)

    @application.exception_handler(EnvironmentBusyError)
    async def environment_busy(request, exception):
        return JSONResponse(status_code=409, content={"detail": str(exception)})
    application.add_middleware(CORSMiddleware, allow_origins=["*"], allow_credentials=False,
                               allow_methods=["*"], allow_headers=["*"])
    if accounts is not None:
        add_authentication(application, accounts, origin, guest_origin, current_workspace, workspace_for)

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
        return [{**task, **{field: snapshot["task_titles"].get(task["id"], {}).get(field, "")
                           for field in ("title_zh", "title_en")}, "category_ids": assignments.get(task["id"], []),
                 "progress": snapshot["progress"].get(task["id"], empty_progress())} for task in tasks]

    def task_details(task_id, *, record_open=False):
        snapshot = workspace().task_snapshot(task_id, builtin=task_id in TASKS, record_open=record_open)
        if snapshot is None:
            raise HTTPException(status_code=404, detail="题目不存在，可能已被删除")
        return library_tasks(snapshot, task_id)[0]

    def task_summaries(tasks):
        return [{key: value for key, value in task.items() if key not in {"hint", "description", "solution", "initial_code", "progress", "test_cases", "tests_revision"}}
                | {"search_text": re.sub(r"data:image/[^;]+;base64,[A-Za-z0-9+/=]+", "", task["description"] + "\n" + task["progress"]["notes"]),
                   "progress": {key: value for key, value in task["progress"].items() if key not in {"code", "notes"}}}
                for task in tasks]

    @application.get("/api/health")
    def health():
        if origin:
            return {"status": "ok", "service": "torchcode", "api_version": API_VERSION}
        return {"status": "ok", "database_id": store.database_id(), "service": "torchcode",
                "project_root": str(Path(__file__).resolve().parent.parent),
                'api_version': API_VERSION, 'backend_revision': loaded_revision, 'pid': os.getpid()}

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

    @application.get("/api/library")
    def get_library():
        snapshot = workspace().snapshot()
        return {"database_id": workspace().database_id(), "api_version": API_VERSION, "categories": snapshot["categories"],
                "tasks": task_summaries(library_tasks(snapshot))}

    @application.get("/api/tasks")
    def list_tasks():
        return task_summaries(library_tasks(workspace().snapshot()))

    @application.get("/api/problem-import/schema")
    def problem_import_schema():
        return ProblemPack.model_json_schema()

    @application.post("/api/problem-import")
    async def import_problems(request: Request, apply: bool = False):
        raw = bytearray()
        async for chunk in request.stream():
            if len(raw) + len(chunk) > MAX_IMPORT_BYTES:
                raise HTTPException(status_code=413, detail="题目文件不能超过 5 MB")
            raw.extend(chunk)
        try:
            pack = ProblemPack.model_validate_json(raw.removeprefix(b"\xef\xbb\xbf"))
        except ValidationError as error:
            issues = error.errors(include_url=False, include_context=False, include_input=False)
            raise HTTPException(status_code=422, detail=issues) from error
        return await run_in_threadpool(workspace().import_problems, [problem.model_dump() for problem in pack.problems], apply)

    @application.post("/api/tasks", status_code=201)
    def create_task(request: TaskInput):
        return task_details(workspace().create_task(request.model_dump()))

    @application.get("/api/tasks/{task_id}")
    def get_task(task_id: str, request: Request):
        account = getattr(request.state, "account", None)
        return task_details(task_id, record_open=account is None or account.role != "guest")

    @application.put("/api/tasks/{task_id}")
    def update_task(task_id: str, request: TaskInput):
        if task_details(task_id)["source"] != "custom":
            raise HTTPException(status_code=400, detail="内置题目内容由判题引擎维护，可以调整分类或添加个人解法")
        excluded_fields = {"solution"} - request.model_fields_set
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
        task = task_details(task_id)
        changes = request.model_dump(exclude_unset=True)
        account = getattr(http_request.state, "account", None)
        if task["source"] == "builtin" and changes.get("status") == "solved" and (account is None or account.role == "owner"):
            raise HTTPException(status_code=400, detail="内置题目通过运行测试标记完成")
        if "draft_updated_at" in changes:
            changes["draft_updated_at"] = (request.draft_updated_at.astimezone(timezone.utc).isoformat(timespec="milliseconds")
                                            if request.draft_updated_at else timestamp())
        return workspace().update_progress(task_id, changes)

    @application.post("/api/submit/{task_id}")
    def submit_code(task_id: str, request: SubmitRequest):
        task = task_details(task_id)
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
            return result
        with environments.lease() as (environment, command):
            result = execute_code(task_id, request.code, **({"command_prefix": command} if command else {}))
        result["environment"] = {"id": environment["id"], "name": environment["name"]}
        if result.get("success"):
            result["progress"] = store.update_progress(task_id, {"status": "solved"}, "tests")
        if not result.get("success") and task["progress"]["status"] != "solved":
            result["progress"] = store.update_progress(task_id, {"status": "attempted"}, "tests")
        return result

    @application.post("/api/categories", status_code=201)
    def create_category(request: CategoryInput):
        category_id = workspace().create_category(request.name)
        return next(category for category in workspace().snapshot()["categories"] if category["id"] == category_id)

    @application.put("/api/categories/order")
    def reorder_categories(request: CategoryOrder):
        workspace().reorder_categories(request.category_ids)
        return {"saved": True}

    @application.put("/api/categories/{category_id}")
    def rename_category(category_id: str, request: CategoryInput):
        workspace().rename_category(category_id, request.name, request.name_zh, request.name_en)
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
        known_ids = {task["id"] for task in library_tasks(store.snapshot())}
        return {"migrated": store.migrate_legacy(set(request.solved_ids), request.drafts, known_ids)}

    @application.get("/api/library/backup")
    def export_backup():
        backup = workspace().export_backup()
        backup["task_ids"] = list(TASKS) + [task["id"] for task in backup["custom_tasks"]]
        return backup

    @application.post("/api/library/restore")
    def import_backup(request: Backup):
        return workspace().import_backup(request.model_dump(), set(TASKS))

    return application


app = create_app()
