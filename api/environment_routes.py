from hmac import compare_digest
import os
from typing import Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field


class EnvironmentSelection(BaseModel):
    environment_id: str = Field(min_length=1, max_length=100)


class EnvironmentCreation(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=40)
    prefix: str | None = Field(default=None, min_length=1, max_length=1024)
    python_version: str | None = Field(default=None, max_length=10)
    kind: Literal["auto", "venv", "conda"] = "auto"
    packages: list[str] = Field(default_factory=list, max_length=30)


class PythonInstallation(EnvironmentSelection):
    python_version: str = "3.11"


class PackageInstallation(EnvironmentSelection):
    packages: list[str] = Field(min_length=1, max_length=30)


class PackageUninstallation(EnvironmentSelection):
    prefix: str = Field(min_length=1, max_length=1024)
    name: str = Field(min_length=1, max_length=200)
    version: str = Field(min_length=1, max_length=200)
    manager: Literal["conda", "pip", "uv"]


class EnvironmentRemoval(EnvironmentSelection):
    prefix: str = Field(min_length=1, max_length=1024)


class ProjectEnvironmentRegistration(BaseModel):
    path: str = Field(min_length=1, max_length=1024)


def create_environment_router(manager):
    router = APIRouter(prefix="/api/environments", tags=["environments"])
    proxy_token = os.environ.get("TORCHCODE_ENVIRONMENT_PROXY_TOKEN", "").encode("utf-8")
    public_origin = os.environ.get("TORCHCODE_ENVIRONMENT_PUBLIC_ORIGIN", "").rstrip("/")

    def require_environment_access(request):
        if getattr(getattr(request.state, "account", None), "role", None) == "owner":
            return
        origin = request.headers.get("origin")
        request_token = request.headers.get("x-torchcode-environment-token", "").encode("utf-8")
        if public_origin and proxy_token and compare_digest(request_token, proxy_token):
            if origin == public_origin or (origin is None and request.method == "GET"):
                return
            raise HTTPException(status_code=403, detail="请从当前 TorchCode 网站管理环境")
        if request.url.hostname not in {"localhost", "127.0.0.1", "::1", "testserver"}:
            raise HTTPException(status_code=403, detail="环境管理仅支持本机访问")
        if origin and urlsplit(origin).hostname not in {"localhost", "127.0.0.1", "::1"}:
            raise HTTPException(status_code=403, detail="请从本机 TorchCode 页面管理环境")
        if request.client and request.client.host not in {"localhost", "127.0.0.1", "::1", "testclient"}:
            raise HTTPException(status_code=403, detail="环境管理仅支持本机访问")

    @router.get("")
    def list_environments(request: Request, refresh: bool = False):
        require_environment_access(request)
        return manager.snapshot(refresh)

    @router.get("/current")
    def current_environment():
        return manager.current()

    @router.put("/current")
    def select_environment(body: EnvironmentSelection, request: Request):
        require_environment_access(request)
        return {"selected": manager.select(body.environment_id), "error": ""}

    @router.post("", status_code=202)
    def create_environment(body: EnvironmentCreation, request: Request):
        require_environment_access(request)
        return {"job_id": manager.create(body.name, body.python_version, body.prefix, body.kind, body.packages)}

    @router.post("/delete", status_code=202)
    def delete_environment(body: EnvironmentRemoval, request: Request):
        require_environment_access(request)
        return {"job_id": manager.remove(body.environment_id, body.prefix)}

    @router.post("/registered", status_code=201)
    def register_project(body: ProjectEnvironmentRegistration, request: Request):
        require_environment_access(request)
        return manager.register_project(body.path.strip())

    @router.delete("/registered/{environment_id}")
    def unregister_project(environment_id: str, request: Request):
        require_environment_access(request)
        manager.unregister_project(environment_id)
        return {"removed": True}

    @router.post("/python", status_code=202)
    def install_python(body: PythonInstallation, request: Request):
        require_environment_access(request)
        return {"job_id": manager.install_python(body.environment_id, body.python_version)}

    @router.post("/packages", status_code=202)
    def install_packages(body: PackageInstallation, request: Request):
        require_environment_access(request)
        return {"job_id": manager.install_packages(body.environment_id, body.packages)}

    @router.get("/packages")
    def list_packages(request: Request, environment_id: str = Query(min_length=1, max_length=100)):
        require_environment_access(request)
        return manager.package_inventory(environment_id)

    @router.post("/packages/uninstall", status_code=202)
    def uninstall_package(body: PackageUninstallation, request: Request):
        require_environment_access(request)
        return {"job_id": manager.uninstall_package(body.environment_id, body.prefix, body.name, body.version, body.manager)}

    return router
