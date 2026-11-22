"""Identify a venv by its Python configuration, without running activation scripts."""

import hashlib
import os
from pathlib import Path
import re


def python_path(prefix):
    return Path(prefix) / ("python.exe" if os.name == "nt" else "bin/python")


def project_python_path(prefix):
    return prefix / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def path_id(prefix, kind):
    normalized = os.path.normcase(str(prefix))
    return kind + "_" + hashlib.sha256(normalized.encode("utf-8")).hexdigest()[:20]


def environment_id(prefix):
    return path_id(Path(prefix).resolve(), "conda")


def project_environment_id(prefix):
    return path_id(prefix, "project")


def project_prefix(value):
    value = value.strip()
    if len(value) > 1 and value[0] == value[-1] == '"':
        value = value[1:-1]
    path = Path(value)
    if (not path.is_absolute() or any(ord(char) < 32 for char in value)
            or (os.name == "nt" and not re.fullmatch(r"[A-Za-z]:", path.drive))):
        raise ValueError("请输入本机项目或虚拟环境的绝对路径")
    if path.parent.name.lower() in {"scripts", "bin"} and re.fullmatch(
        r"(?:activate(?:\.(?:ps1|bat|fish|csh))?|python(?:\d+(?:\.\d+)?)?(?:\.exe)?)", path.name.lower()
    ):
        path = path.parent.parent
    try:
        if not (path / "pyvenv.cfg").is_file() and (path / ".venv" / "pyvenv.cfg").is_file():
            path = path / ".venv"
        return path.resolve(strict=True)
    except (OSError, RuntimeError) as error:
        raise ValueError("找不到虚拟环境，请检查所填路径") from error


def project_metadata(prefix):
    configuration = prefix / "pyvenv.cfg"
    try:
        if prefix.resolve(strict=True) != prefix or (prefix / "conda-meta" / "history").is_file() or not configuration.is_file():
            return None
        with configuration.open(encoding="utf-8-sig", errors="replace") as source:
            fields = dict(tuple(part.strip() for part in line.split("=", 1))
                          for line in source.read(16_384).splitlines() if "=" in line)
    except (OSError, RuntimeError):
        return None
    if not fields.get("home"):
        return None
    version = fields.get("version_info") or fields.get("version", "")
    return {
        "kind": "uv" if fields.get("uv") else "venv",
        "version": version if re.fullmatch(r"\d+(?:\.\d+){1,2}", version) else "",
    }
