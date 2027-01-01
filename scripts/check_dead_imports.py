"""Fail when a production Python module imports a name it never uses.

Stdlib-only dead-code guard for the maintenance wish: keeps verified unused
imports from creeping back without adding a linter dependency to CI.
Names listed in ``__all__`` count as re-exports, and a trailing ``noqa``
comment on the import line opts out for intentional side-effect imports.
"""

from __future__ import annotations

import ast
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
SCAN_DIRS = ("api", "scripts", "torch_judge")


def unused_imports(path: Path) -> list[str]:
    source = path.read_text(encoding="utf-8")
    tree = ast.parse(source, filename=str(path))
    lines = source.splitlines()
    imported: dict[str, int] = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                imported[alias.asname or alias.name.split(".")[0]] = node.lineno
        elif isinstance(node, ast.ImportFrom):
            if node.module == "__future__":
                continue
            for alias in node.names:
                if alias.name != "*":
                    imported[alias.asname or alias.name] = node.lineno
    used = {
        node.id
        for node in ast.walk(tree)
        if isinstance(node, ast.Name)
    } | {
        node.attr
        for node in ast.walk(tree)
        if isinstance(node, ast.Attribute)
    }
    # String annotations and __all__ re-exports count as use.
    for node in ast.walk(tree):
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            for name in imported:
                if name in node.value:
                    used.add(name)
    return [
        f"{path.relative_to(ROOT)}:{line}: unused import {name!r}"
        for name, line in sorted(imported.items(), key=lambda item: item[1])
        if name not in used and "noqa" not in lines[line - 1]
    ]


def main() -> int:
    problems: list[str] = []
    for dirname in SCAN_DIRS:
        for path in sorted((ROOT / dirname).rglob("*.py")):
            if "tests" in path.parts or path.name == "__init__.py":
                continue
            problems.extend(unused_imports(path))
    if problems:
        print("\n".join(problems))
        return 1
    print("No unused imports in api/, scripts/, torch_judge/.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
