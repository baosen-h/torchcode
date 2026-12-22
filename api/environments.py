"""Discover local Python runtimes and run explicit, logged environment jobs."""

from contextlib import contextmanager
from copy import deepcopy
from importlib.metadata import distributions
from importlib.util import find_spec
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import threading
import time
from uuid import uuid4

from api.custom_runner import stop_worker
from api.project_environments import environment_id, project_environment_id, project_metadata, project_prefix, project_python_path, python_path

LOG_LIMIT = 64_000
JOB_TIMEOUT_SECONDS = 1800
PACKAGE_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*(?:\[[A-Za-z0-9_,.-]+\])?(?:(?:==|>=|<=|~=|!=|>|<)[A-Za-z0-9.*+!_-]+(?:,(?:==|>=|<=|~=|!=|>|<)[A-Za-z0-9.*+!_-]+)*)?$")
PACKAGE_NAME = re.compile(r"[A-Za-z0-9_][A-Za-z0-9._-]*")
# Conda's Windows command wrapper requires a single line for Python's -c argument.
PACKAGE_INVENTORY = " ".join((
    "from importlib.metadata import distributions; import json; from sysconfig import get_paths;",
    "paths = get_paths(); package_paths = list(dict.fromkeys((paths['purelib'], paths['platlib'])));",
    "print(json.dumps([{'name': item.metadata['Name'], 'version': item.version}",
    "for item in distributions(path=package_paths)]))",
))
PYTHON_VERSIONS = {"3.10", "3.11", "3.12", "3.13"}
STARTUP_SETTINGS = Path(__file__).resolve().parent.parent / "data" / "startup-backend.json"
PROJECT_VENV = STARTUP_SETTINGS.parent.parent / ".venv"


class EnvironmentBusyError(ValueError):
    pass


def process_flags():
    if os.name == "nt":
        return {"creationflags": subprocess.CREATE_NO_WINDOW}
    return {"start_new_session": True}


def find_conda():
    candidates = [os.environ.get("TORCHCODE_CONDA_EXE"), os.environ.get("CONDA_EXE"), shutil.which("conda.exe")]
    for name in ("anaconda3", "miniconda3", "Anaconda3", "Miniconda3"):
        candidates.append(str(Path.home() / name / "Scripts" / "conda.exe"))
    candidates.append(shutil.which("conda"))
    for candidate in candidates:
        if candidate and Path(candidate).is_file() and Path(candidate).suffix.lower() not in {".bat", ".cmd"}:
            return str(Path(candidate).resolve())
    return None


def detect_vps_languages():
    """Detect CPU language toolchains installed on this VPS backend without spawning subprocesses."""
    py_ver = f"Python {sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}"
    specs = [
        ("python", "Python", [sys.executable], py_ver),
        ("c", "C (GCC/Clang)", [shutil.which("gcc"), shutil.which("clang")], ""),
        ("cpp", "C++ (G++/Clang++)", [shutil.which("g++"), shutil.which("clang++")], ""),
        ("node", "Node.js", [shutil.which("node")], ""),
        ("rust", "Rust", [shutil.which("rustc")], ""),
    ]
    runtimes = []
    for lang_id, label, candidates, known_version in specs:
        binary = next((c for c in candidates if c), "")
        runtimes.append({
            "id": lang_id,
            "name": label,
            "binary": Path(binary).name if binary else "",
            "version": known_version or (Path(binary).name if binary else ""),
            "installed": bool(binary),
        })
    return runtimes


def environment_capabilities(environment):
    if environment.get("is_backend"):
        return {
            **environment,
            "has_torch": find_spec("torch") is not None,
            "has_numpy": find_spec("numpy") is not None,
        }
    prefix = environment.get("prefix")
    if not prefix or not environment.get("has_python"):
        return {**environment, "has_torch": False, "has_numpy": False}
    root = Path(prefix)
    site_dirs = [root / "Lib" / "site-packages"]
    lib_dir = root / "lib"
    if lib_dir.is_dir():
        site_dirs.extend(path / "site-packages" for path in lib_dir.glob("python*") if path.is_dir())
    has_torch = any((site / "torch").exists() for site in site_dirs)
    has_numpy = any((site / "numpy").exists() for site in site_dirs)
    return {**environment, "has_torch": has_torch, "has_numpy": has_numpy}


def is_plain_path(path):
    try:
        attributes = path.lstat()
        return not stat.S_ISLNK(attributes.st_mode) and not (
            getattr(attributes, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)
    except OSError:
        return False


def new_environment_prefix(value):
    path = Path(value)
    valid = path.is_absolute() and bool(path.name) and ".." not in path.parts and not any(ord(char) < 32 for char in value)
    if os.name == "nt":
        valid = valid and bool(re.fullmatch(r"[A-Za-z]:", path.drive)) and all(
            not re.search(r'[<>:"|?*]', part) and part == part.rstrip(". ") and not Path(part).is_reserved()
            for part in path.parts[1:]
        )
    if not valid:
        raise ValueError("请输入本机新环境目录的绝对路径")
    try:
        parent = path.parent.resolve(strict=True)
        if not parent.is_dir():
            raise NotADirectoryError(parent)
        destination = parent / path.name
        if os.path.lexists(destination):
            raise ValueError("目标目录已存在，请填写一个尚未创建的目录")
        return destination
    except (OSError, RuntimeError) as error:
        raise ValueError("新环境的上一级目录必须已存在且可访问") from error


def is_removable_prefix(prefix, protected, other_prefixes):
    marker = prefix / "conda-meta" / "history"
    if not prefix.is_absolute() or not prefix.name or not is_plain_path(prefix):
        return False
    if prefix.resolve() != prefix or any(path.is_relative_to(prefix) for path in (*protected, *other_prefixes)):
        return False
    return is_plain_path(marker.parent) and is_plain_path(marker) and marker.is_file()


def directory_identity(path):
    info = path.stat(follow_symlinks=False)
    return info.st_dev, info.st_ino


def validate_packages(packages):
    if not isinstance(packages, list) or not 1 <= len(packages) <= 30:
        raise ValueError("请填写 1–30 个依赖包，每行一个")
    for package in packages:
        if not isinstance(package, str) or len(package) > 200 or not PACKAGE_PATTERN.fullmatch(package):
            raise ValueError("依赖请使用包名或版本条件，例如 numpy、pandas==2.2.3；不支持命令、网址或本地文件")
    return list(dict.fromkeys(packages))


def normalized_package_name(name):
    return re.sub(r"[-_.]+", "-", name).lower()


def package_process_environment():
    environment = {**os.environ, "PYTHONUNBUFFERED": "1", "PYTHONIOENCODING": "utf-8",
                   "PIP_USER": "0", "PIP_NO_INPUT": "1", "PYTHONNOUSERSITE": "1"}
    for name in ("PYTHONPATH", "PYTHONHOME", "PIP_TARGET", "PIP_PREFIX", "PIP_ROOT", "UV_TARGET", "UV_PREFIX"):
        environment.pop(name, None)
    return environment


def read_package_command(command):
    try:
        result = subprocess.run(command, stdin=subprocess.DEVNULL, capture_output=True, text=True, encoding="utf-8",
                                errors="replace", timeout=25, env=package_process_environment(), **process_flags())
        if result.returncode:
            raise ValueError(result.stderr.strip() or result.stdout.strip() or str(result.returncode))
        return json.loads(result.stdout)
    except (OSError, ValueError, subprocess.TimeoutExpired) as error:
        raise ValueError(f"读取包信息失败：{str(error)[:1500]}") from error


def conda_package_records(prefix):
    records = []
    python_names = set()
    try:
        for path in (prefix / "conda-meta").glob("*.json"):
            record = json.loads(path.read_text(encoding="utf-8"))
            if not record.get("name") or not record.get("version"):
                continue
            records.append(record)
            for file in record.get("files", ()):
                match = re.search(r"(?:^|/)site-packages/([^/]+?)\.(?:dist-info|egg-info)(?:/|$)", file, re.IGNORECASE)
                if match:
                    python_names.add(normalized_package_name(match[1].split("-", 1)[0]))
    except (OSError, ValueError, AttributeError, TypeError) as error:
        raise ValueError(f"读取包信息失败：{str(error)[:1500]}") from error
    return records, python_names


class EnvironmentManager:
    def __init__(self, settings_path, conda_executable=None):
        self.path = Path(settings_path)
        self.conda = conda_executable or find_conda()
        self.lock = threading.RLock()
        self.catalog_lock = threading.Lock()
        self.catalog = []
        self.catalog_at = 0
        self.discovery_error = ""
        self.active_runs = 0
        self.job = None
        self.job_process = None
        self.is_closing = False
        self.selected_id = "backend"
        self.registered = {}
        try:
            settings = json.loads(self.path.read_text(encoding="utf-8"))
            self.selected_id = settings.get("selected_id", "backend")
            self.registered = {
                Path(prefix): kind for prefix, kind in settings.get("project_environments", {}).items()
                if Path(prefix).is_absolute() and kind in {"uv", "venv"}
            }
        except (OSError, ValueError, AttributeError):
            pass

    def backend(self):
        return {"id": "backend", "name": "后端 Python（默认）", "prefix": sys.prefix, "kind": "backend",
                "python": sys.executable, "has_python": True, "is_backend": True,
                "can_install": False, "can_delete": False, "version": sys.version.split()[0]}

    def protected_locations(self, info):
        paths = [sys.executable, sys.prefix, Path.home(), STARTUP_SETTINGS, self.path,
                 info.get("root_prefix"), info.get("active_prefix"), os.environ.get("CONDA_PREFIX"), self.conda]
        paths.extend(self.project_roots())
        try:
            startup_python = json.loads(STARTUP_SETTINGS.read_text(encoding="utf-8-sig")).get("python")
            paths.append(startup_python)
        except (OSError, ValueError, AttributeError):
            pass
        return {path.resolve() for value in paths if value and (path := Path(value)).is_absolute()}

    def conda_environments(self, info):
        prefixes = list(dict.fromkeys(Path(prefix) for prefix in info.get("envs", []) if Path(prefix).is_absolute()))
        canonical_prefixes = {prefix: prefix.resolve() for prefix in prefixes}
        protected = self.protected_locations(info)
        root = info.get("root_prefix")
        base = Path(root).resolve() if root else None
        backend_python = Path(sys.executable).resolve()
        backend_prefix = Path(sys.prefix).resolve()
        for prefix, canonical in canonical_prefixes.items():
            python = python_path(prefix)
            is_backend = canonical == backend_prefix or python.resolve() == backend_python
            is_base = canonical == base
            others = (path for source, path in canonical_prefixes.items() if source != prefix)
            can_manage = not is_base and not is_backend
            can_delete = can_manage and is_removable_prefix(prefix, protected, others)
            yield {"id": environment_id(canonical), "name": "base" if is_base else prefix.name,
                   "prefix": str(prefix), "python": str(python), "has_python": python.is_file(), "kind": "conda",
                   "is_backend": is_backend, "can_install": can_manage, "can_delete": can_delete}

    def project_roots(self):
        roots = self.registered.copy()
        for value in (str(PROJECT_VENV), os.environ.get("VIRTUAL_ENV")):
            if not value:
                continue
            try:
                path = project_prefix(value)
                metadata = project_metadata(path)
                if metadata and path != Path(sys.prefix).resolve():
                    roots.setdefault(path, metadata["kind"])
            except (ValueError, OSError):
                continue
        return roots

    def project_environments(self):
        for prefix, kind in self.project_roots().items():
            if prefix == Path(sys.prefix).resolve():
                continue
            metadata = project_metadata(prefix)
            python = project_python_path(prefix)
            name = prefix.parent.name if prefix.name.lower() == ".venv" else prefix.name
            has_python = bool(metadata and python.is_file())
            yield {
                "id": project_environment_id(prefix), "prefix": str(prefix), "name": name,
                "python": str(python), "has_python": has_python,
                "registered": prefix in self.registered, "kind": metadata["kind"] if metadata else kind,
                "version": metadata["version"] if metadata else "", "can_install": has_python, "can_delete": False,
            }

    def discover(self, refresh=False):
        return [self.backend(), *self.project_environments(), *self.discover_conda(refresh)]

    def discover_conda(self, refresh):
        with self.catalog_lock:
            if not refresh and self.catalog_at and time.monotonic() - self.catalog_at < 30:
                return deepcopy(self.catalog)
            environments = []
            self.discovery_error = ""
            if not self.conda:
                self.discovery_error = "未找到 Conda，仍可创建独立 Python 虚拟环境。环境位于运行后端的服务器。"
                self.catalog = environments
                self.catalog_at = time.monotonic()
                return deepcopy(environments)
            try:
                result = subprocess.run([self.conda, "info", "--json"], stdin=subprocess.DEVNULL, capture_output=True,
                                        text=True, encoding="utf-8", errors="replace", timeout=20, **process_flags())
                if result.returncode:
                    raise ValueError(result.stderr[-2000:] or result.stdout[-2000:])
                environments.extend(list(self.conda_environments(json.loads(result.stdout))))
            except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired) as error:
                self.discovery_error = f"读取 Conda 环境失败：{str(error)[:2000]}"
            self.catalog = environments
            self.catalog_at = time.monotonic()
            return deepcopy(environments)

    def resolve(self, identifier, require_python=True):
        if identifier == "backend":
            return self.backend()
        is_project = identifier.startswith("project_")
        source = self.project_environments() if is_project else self.discover()
        environment = next((item for item in source if item["id"] == identifier), None)
        if environment is None:
            raise ValueError("环境已不存在，请刷新环境列表重新选择")
        if require_python and is_project and not environment["has_python"]:
            raise ValueError("项目环境已不可用，请恢复该目录中的 Python 或切换环境")
        if require_python and not is_project and not python_path(environment["prefix"]).is_file():
            raise ValueError("这个 Conda 环境尚未安装 Python，请先在环境管理中安装 Python")
        return environment

    def command(self, environment):
        if environment["id"] == "backend":
            return [sys.executable]
        if environment.get("kind") in {"uv", "venv"}:
            return [environment["python"]]
        if not self.conda:
            raise ValueError("Conda 不可用，请刷新环境列表")
        # Use the absolute interpreter so an empty Conda prefix cannot fall back to system Python.
        return [self.conda, "run", "--no-capture-output", "--prefix", environment["prefix"], environment["python"]]

    def current(self):
        with self.lock:
            identifier = self.selected_id
        try:
            return {"selected": environment_capabilities(self.resolve(identifier)), "error": ""}
        except ValueError as error:
            return {"selected": {"id": identifier, "name": "所选环境不可用", "has_python": False, "has_torch": False, "has_numpy": False}, "error": str(error)}

    def snapshot(self, refresh=False):
        with self.lock:
            job = deepcopy(self.job)
            active_runs = self.active_runs
        environments = [environment_capabilities(env) for env in self.discover(refresh)]
        if job:
            try:
                with Path(job.pop("log_path")).open("rb") as log:
                    log.seek(0, 2)
                    log.seek(max(0, log.tell() - LOG_LIMIT))
                    job["log"] = log.read().decode("utf-8", errors="replace")
            except OSError:
                job["log"] = "正在准备…"
        return {"environments": environments, **self.current(), "vps_languages": detect_vps_languages(),
                "conda_available": bool(self.conda),
                "creation_kinds": ["venv", *(["conda"] if self.conda else [])],
                "venv_python_version": f"{sys.version_info.major}.{sys.version_info.minor}",
                "host_os": "windows" if os.name == "nt" else "linux",
                "discovery_error": self.discovery_error, "job": job, "active_runs": active_runs}

    def ensure_idle(self):
        if self.is_closing:
            raise EnvironmentBusyError("后端正在关闭，请稍后重试")
        if self.job and self.job["status"] == "running":
            if self.job.get("kind") == "delete":
                raise EnvironmentBusyError("环境正在删除，请等待完成")
            if self.job.get("kind") == "uninstall":
                raise EnvironmentBusyError("包正在卸载，请等待完成")
            raise EnvironmentBusyError("环境安装任务正在执行，请等待完成")

    def select(self, identifier):
        with self.lock:
            self.ensure_idle()
            environment = self.resolve(identifier)
            self.save_settings(identifier, self.registered)
        return environment

    def save_settings(self, identifier, registered):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=self.path.parent, delete=False) as temporary:
            json.dump({"selected_id": identifier, "project_environments": {str(path): kind for path, kind in registered.items()}}, temporary)
            temporary_path = Path(temporary.name)
        try:
            os.replace(temporary_path, self.path)
        finally:
            temporary_path.unlink(missing_ok=True)
        self.selected_id = identifier
        self.registered = registered

    def register_project(self, value):
        prefix = project_prefix(value)
        if prefix == Path(sys.prefix).resolve():
            return self.backend()
        metadata = project_metadata(prefix)
        if not metadata or not project_python_path(prefix).is_file():
            raise ValueError("所选目录不是可用的 uv 或 venv 环境，请选择包含 pyvenv.cfg 和 Python 的目录")
        identifier = project_environment_id(prefix)
        with self.lock:
            self.ensure_idle()
            if prefix in self.project_roots():
                return self.resolve(identifier)
            self.save_settings(self.selected_id, {**self.registered, prefix: metadata["kind"]})
            with self.catalog_lock:
                self.catalog_at = 0
            return self.resolve(identifier)

    def unregister_project(self, identifier):
        with self.lock:
            self.ensure_idle()
            if identifier == self.selected_id:
                raise ValueError("请先切换运行环境，再移出此环境")
            remaining = {path: kind for path, kind in self.registered.items() if project_environment_id(path) != identifier}
            if len(remaining) == len(self.registered):
                raise ValueError("找不到已添加的项目环境")
            self.save_settings(self.selected_id, remaining)
            with self.catalog_lock:
                self.catalog_at = 0

    @contextmanager
    def lease(self):
        with self.lock:
            self.ensure_idle()
            environment = self.resolve(self.selected_id)
            self.active_runs += 1
        try:
            yield environment, None if environment["id"] == "backend" else self.command(environment)
        finally:
            with self.lock:
                self.active_runs -= 1

    def start_job(self, title, commands, *, creation_prefix=None, removal_target=None, kind="install", preflight=None, register_prefix=None):
        with self.lock:
            self.ensure_idle()
            if removal_target is not None:
                kind = "delete"
            if self.active_runs:
                if kind == "delete":
                    raise EnvironmentBusyError("有代码正在运行，请结束后再删除环境")
                if kind == "uninstall":
                    raise EnvironmentBusyError("有代码正在运行，请结束后再卸载包")
                raise EnvironmentBusyError("有代码正在运行，请运行结束后再安装环境或依赖")
            job_id = uuid4().hex
            directory = self.path.parent / "environment-logs"
            directory.mkdir(parents=True, exist_ok=True)
            self.job = {"id": job_id, "title": title, "status": "running", "log_path": str(directory / f"{job_id}.log"),
                        "kind": kind,
                        "message": "正在执行，请等待…", "started_at": time.time(), "finished_at": None}
            threading.Thread(target=self.run_job, args=(job_id, commands, creation_prefix, removal_target, kind, preflight, register_prefix),
                             daemon=True).start()
            return job_id

    def run_job(self, job_id, commands, creation_prefix, removal_target, kind, preflight, register_prefix=None):
        is_removal = removal_target is not None
        message = {"delete": "环境已删除。", "uninstall": "包已卸载。",
                   "install": "安装完成。刷新环境列表后即可使用。"}[kind]
        status = "succeeded"
        try:
            with Path(self.job["log_path"]).open("wb") as log:
                if preflight:
                    preflight()
                if creation_prefix is not None:
                    if new_environment_prefix(str(creation_prefix)) != creation_prefix:
                        raise RuntimeError("环境路径已变化，请刷新环境列表后重新确认")
                    creation_prefix.mkdir()
                for command in commands:
                    with self.lock:
                        if self.is_closing:
                            if is_removal:
                                raise RuntimeError("服务已关闭，环境删除中断；请检查目录和日志。")
                            if kind == "uninstall":
                                raise RuntimeError("服务已关闭，包卸载中断；请刷新包列表并查看日志。")
                            raise RuntimeError("服务已关闭，安装中断；环境可能只安装了一部分，请检查后重试。")
                        if is_removal:
                            removal_prefix, identity = removal_target
                            if not is_removable_prefix(removal_prefix, (), ()) or directory_identity(removal_prefix) != identity:
                                raise RuntimeError("无法验证目标仍是原来的 Conda 环境，请刷新后重试")
                        log.write(("> " + subprocess.list2cmdline(command) + "\n\n").encode("utf-8"))
                        log.flush()
                        self.job_process = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=log, stderr=log,
                                                            env=package_process_environment(), **process_flags())
                        process = self.job_process
                    try:
                        return_code = process.wait(timeout=JOB_TIMEOUT_SECONDS)
                    except subprocess.TimeoutExpired:
                        stop_worker(process)
                        process.wait(timeout=10)
                        if is_removal:
                            raise RuntimeError("删除超过 30 分钟，已停止。请检查目录和日志。")
                        if kind == "uninstall":
                            raise RuntimeError("卸载超过 30 分钟，已停止。请刷新包列表并查看日志。")
                        raise RuntimeError("安装超过 30 分钟，已停止。请检查网络及下方日志后重试。")
                    if return_code:
                        if is_removal:
                            raise RuntimeError(f"删除失败（退出码 {return_code}），请检查目录和日志。")
                        if kind == "uninstall":
                            raise RuntimeError(f"卸载失败（退出码 {return_code}），请查看日志。")
                        raise RuntimeError(f"安装失败（退出码 {return_code}），请查看日志。已有环境可能部分更新，请检查后重试。")
                if is_removal and os.path.lexists(removal_prefix):
                    raise RuntimeError("Conda 退出后环境目录仍存在，请检查是否有程序正在使用它。")
        except Exception as error:
            status, message = "failed", str(error)
        finally:
            with self.lock:
                if register_prefix is not None and project_metadata(register_prefix) and project_python_path(register_prefix).is_file():
                    try:
                        metadata = project_metadata(register_prefix)
                        self.save_settings(self.selected_id, {**self.registered, register_prefix: metadata["kind"]})
                        self.job["environment_id"] = project_environment_id(register_prefix)
                    except (OSError, ValueError) as error:
                        status, message = "failed", f"环境已创建，但保存环境列表失败：{error}。可用添加已有环境重新添加：{register_prefix}"
                self.job_process = None
                if self.job and self.job["id"] == job_id:
                    self.job.update(status=status, message=message, finished_at=time.time())
                with self.catalog_lock:
                    self.catalog_at = 0

    def create(self, name, version, prefix=None, kind="conda", packages=None):
        if kind == "auto":
            kind = "conda" if self.conda else "venv"
        version = version or (f"{sys.version_info.major}.{sys.version_info.minor}" if kind == "venv" else "3.11")
        dependencies = validate_packages(packages) if packages else []
        if kind == "venv":
            return self.create_virtual(name, version, prefix, dependencies)
        if kind != "conda":
            raise ValueError("请选择独立 Python 或 Conda 环境")
        if not self.conda:
            raise ValueError("未找到 Conda，不能创建环境")
        if version not in PYTHON_VERSIONS:
            raise ValueError("请选择有效的环境名及 Python 版本")
        if prefix is not None and name is None:
            path = new_environment_prefix(prefix)
            commands = self.conda_creation_commands(["--prefix", str(path)], str(python_path(path)), version, dependencies)
            return self.start_job(f"创建环境 {path.name}", commands, creation_prefix=path)
        if prefix is not None or name is None:
            raise ValueError("请填写环境名称或自定义路径，两者只选一项")
        if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]{0,39}", name):
            raise ValueError("环境名需以英文字母开头，仅支持字母、数字、下划线和短横线，最长 40 字符")
        if name.lower() in {"base", "root"}:
            raise ValueError("请选择有效的环境名及 Python 版本")
        if any(item["name"].lower() == name.lower() for item in self.discover(refresh=True)):
            raise ValueError("同名环境已存在，请使用其他名称，或为已有环境安装 Python")
        commands = self.conda_creation_commands(["--name", name], "python", version, dependencies)
        return self.start_job(f"创建环境 {name}", commands)

    def conda_creation_commands(self, target, python, version, dependencies):
        commands = [[self.conda, "create", *target, f"python={version}", "pip", "--yes"]]
        if dependencies:
            commands.append([self.conda, "run", "--no-capture-output", *target, python, "-m", "pip", "install", *dependencies])
        return commands

    def create_virtual(self, name, version, prefix, packages):
        current_version = f"{sys.version_info.major}.{sys.version_info.minor}"
        if version != current_version:
            raise ValueError(f"独立 Python 环境使用服务器已安装的 Python {current_version}；其他版本请使用 Conda")
        if prefix is not None and name is not None:
            raise ValueError("请填写环境名称或自定义路径，两者只选一项")
        if prefix is None:
            if not name or not re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]{0,39}", name) or name.lower() in {"base", "root"}:
                raise ValueError("环境名需以英文字母开头，仅支持字母、数字、下划线和短横线，最长 40 字符")
            if any(item["name"].lower() == name.lower() for item in self.discover(refresh=True)):
                raise ValueError("同名环境已存在，请使用其他名称")
            directory = self.path.parent / "environments"
            directory.mkdir(parents=True, exist_ok=True)
            prefix = str(directory.resolve() / name)
        path = new_environment_prefix(prefix)
        python = str(project_python_path(path))
        uv = shutil.which("uv")
        commands = [[sys.executable, "-I", "-m", "venv", str(path)]]
        if uv:
            commands = [[uv, "--no-config", "venv", "--seed", "--python", sys.executable, str(path)]]
        if packages:
            commands.append([python, "-I", "-m", "pip", "install", "--disable-pip-version-check", "--no-input", *packages])
        return self.start_job(f"创建环境 {path.name}", commands, creation_prefix=path, register_prefix=path)

    def remove(self, identifier, expected_prefix):
        with self.lock:
            self.ensure_idle()
            if identifier in {"backend", self.selected_id}:
                raise ValueError("不能删除后端或当前使用的环境，请先切换运行环境")
            environment = next((item for item in self.discover(refresh=True) if item["id"] == identifier), None)
            if not environment or environment["prefix"] != expected_prefix:
                raise ValueError("环境路径已变化，请刷新环境列表后重新确认")
            if not environment.get("can_delete"):
                raise ValueError("该环境受保护，或无法验证为可删除的 Conda 环境")
            prefix = Path(environment["prefix"])
            try:
                target = (prefix, directory_identity(prefix))
            except OSError as error:
                raise ValueError("无法验证目标仍是原来的 Conda 环境，请刷新后重试") from error
            command = [self.conda, "env", "remove", "--prefix", str(prefix), "--yes"]
            return self.start_job(f"删除环境 {environment['name']}", [command], removal_target=target)

    def install_python(self, identifier, version):
        environment = self.resolve(identifier, require_python=False)
        if version not in PYTHON_VERSIONS or not environment["can_install"] or environment.get("kind") in {"uv", "venv"}:
            raise ValueError("不能修改后端或 base 环境，请新建独立环境")
        if python_path(environment["prefix"]).is_file():
            raise ValueError("该环境已有 Python，无需重复安装")
        return self.start_job(f"安装 Python · {environment['name']}", [[self.conda, "install", "--prefix", environment["prefix"], f"python={version}", "pip", "--yes"]])

    def install_packages(self, identifier, packages):
        packages = validate_packages(packages)
        environment = self.resolve(identifier)
        if not environment["can_install"]:
            raise ValueError("后端及 base 环境仅用于运行；请新建独立环境后安装依赖")
        if environment.get("kind") in {"uv", "venv"}:
            installer, command = self.project_package_tool(environment)
        else:
            installer, command = "pip", self.command(environment) + ["-m", "pip"]
        options = (["--disable-pip-version-check", "--no-input", "--prefix", environment["prefix"]] if installer == "pip"
                   else ["--python", environment["python"], "--no-python-downloads"])
        command += ["install", *options, *packages]
        return self.start_job(f"安装依赖 · {environment['name']}", [command])

    def project_package_tool(self, environment, python_names=None):
        uv = shutil.which("uv")
        if uv:
            if python_names is None and environment["kind"] == "venv":
                python_names = {normalized_package_name(package["name"]) for package in self.python_packages(environment)}
            if environment["kind"] == "uv" or "pip" not in python_names:
                return "uv", [uv, "--no-config", "pip"]
        return "pip", [environment["python"], "-I", "-m", "pip"]

    def python_packages(self, environment):
        if environment["id"] == "backend":
            packages = [{"name": info.metadata["Name"], "version": info.version} for info in distributions()]
        else:
            command = self.command(environment) + ["-I", "-B", "-c", PACKAGE_INVENTORY]
            packages = read_package_command(command)
        return [package for package in packages if package["name"]
                and PACKAGE_NAME.fullmatch(package["name"]) and package["version"]]

    def package_inventory(self, identifier):
        with self.lock:
            self.ensure_idle()
            environment = self.resolve(identifier, require_python=False)
            kind = environment.get("kind", "conda")
            if kind in {"uv", "venv"} and not environment["has_python"]:
                raise ValueError("项目环境已不可用，请恢复该目录中的 Python 或切换环境")
            prefix = Path(environment["prefix"])
            conda_records, conda_python_names = conda_package_records(prefix) if kind == "conda" else ([], set())
            has_python = python_path(prefix).is_file() if kind == "conda" else environment["has_python"]
            python_packages = self.python_packages(environment) if has_python else []
            names = {normalized_package_name(package["name"]) for package in python_packages}
            installer = self.project_package_tool(environment, names)[0] if kind in {"uv", "venv"} else "pip"
            packages = []
            for record in conda_records:
                name = record["name"]
                conda_python_names.add(normalized_package_name(name))
                packages.append({"name": name, "version": record["version"], "manager": "conda",
                                 "can_uninstall": environment["can_install"] and name not in {"python", "pip"}})
            for package in python_packages:
                name = normalized_package_name(package["name"])
                if name in conda_python_names:
                    continue
                conda_python_names.add(name)
                packages.append({**package, "manager": installer,
                                 "can_uninstall": environment["can_install"] and name != "pip"
                                 and (installer == "uv" or "pip" in names)})
            return {"prefix": environment["prefix"], "packages": sorted(packages, key=lambda item: item["name"].lower())}

    def uninstall_package(self, identifier, prefix, name, version, manager):
        if not PACKAGE_NAME.fullmatch(name):
            raise ValueError("请选择已安装的包")
        with self.lock:
            self.ensure_idle()
            if self.active_runs:
                raise EnvironmentBusyError("有代码正在运行，请结束后再卸载包")
            inventory = self.package_inventory(identifier)
            if inventory["prefix"] != prefix:
                raise ValueError("环境路径已变化，请刷新环境列表后重新确认")
            package = next((item for item in inventory["packages"] if
                            (item["name"], item["version"], item["manager"]) == (name, version, manager)), None)
            if package is None:
                raise ValueError("已安装的包发生变化，请刷新列表后重新确认")
            if not package["can_uninstall"]:
                raise ValueError("此包在当前环境中仅可查看")
            environment = self.resolve(identifier, require_python=False)
            preflight = None
            if manager == "conda":
                command = [self.conda, "remove", "--prefix", prefix, "--yes", "--offline", name]
                preflight = lambda: self.check_conda_removal(command, name)
            elif manager == "uv":
                installer, command = self.project_package_tool(environment, set())
                if installer != "uv":
                    raise ValueError("未找到 uv，请刷新包列表后重试")
                command += ["uninstall", "--python", environment["python"], "--no-python-downloads", name]
            else:
                command = self.command(environment) + ["-I", "-m", "pip", "uninstall", "--yes", "--", name]
            title = f"卸载 {name} · {environment['name']}"
            return self.start_job(title, [command], kind="uninstall", preflight=preflight)

    @staticmethod
    def check_conda_removal(command, name):
        plan = read_package_command([*command, "--dry-run", "--json"])
        actions = plan.get("actions", {})
        unlinks = {record["name"] for record in actions.get("UNLINK", [])}
        if unlinks != {name} or actions.get("LINK"):
            raise ValueError("Conda 需要同时修改其他包，请在终端中查看并确认 Conda 的卸载计划。")

    def close(self):
        with self.lock:
            self.is_closing = True
            process = self.job_process
        if process and process.poll() is None:
            stop_worker(process)
