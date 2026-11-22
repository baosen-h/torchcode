# /// script
# requires-python = ">=3.10"
# dependencies = ["mcp>=1.12,<2"]
# ///
"""Expose TorchCode problem import tools on MCP stdio."""

import json
import os
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

from mcp.server.fastmcp import FastMCP
from mcp.types import ToolAnnotations


server = FastMCP("TorchCode")
DEFAULT_URL = "http://127.0.0.1:3000"


def request_api(path: str, pack: dict[str, Any] | None = None) -> dict[str, Any]:
    base = os.environ.get("TORCHCODE_MCP_URL", DEFAULT_URL).rstrip("/")
    address = urlsplit(base)
    if address.scheme != "http" or address.hostname not in {"127.0.0.1", "localhost", "::1"} or address.path or address.query or address.fragment or address.username is not None:
        raise ValueError("TORCHCODE_MCP_URL must be a local HTTP origin, such as http://127.0.0.1:3000")
    body = json.dumps(pack, ensure_ascii=False).encode("utf-8") if pack is not None else None
    request = Request(base + "/api/problem-import" + path, data=body, headers={"Content-Type": "application/json"})
    try:
        with urlopen(request, timeout=60) as response:
            return json.load(response)
    except HTTPError as error:
        detail = error.read(8192).decode("utf-8", errors="replace")
        raise ValueError(f"TorchCode returned HTTP {error.code}: {detail}") from error
    except (OSError, URLError) as error:
        raise ValueError(f"Could not reach TorchCode at {base}. Start the app and retry.") from error


@server.tool(annotations=ToolAnnotations(readOnlyHint=True, openWorldHint=False))
def problem_pack_format() -> dict[str, Any]:
    """Read the supported problem pack JSON schema, instructions, and an example."""
    resources = Path(__file__).resolve().parents[1] / "web" / "public" / "problem-import"
    return {
        "guide": (resources / "format.md").read_text(encoding="utf-8"),
        "example": json.loads((resources / "example.json").read_text(encoding="utf-8")),
        "schema": request_api("/schema"),
    }


@server.tool(annotations=ToolAnnotations(readOnlyHint=True, openWorldHint=False))
def preview_problem_pack(pack: dict[str, Any]) -> dict[str, Any]:
    """Validate a TorchCode problem pack and preview new questions, categories, and duplicates."""
    return request_api("", pack)


@server.tool(annotations=ToolAnnotations(readOnlyHint=False, destructiveHint=False, idempotentHint=True, openWorldHint=False))
def import_problem_pack(pack: dict[str, Any]) -> dict[str, Any]:
    """Add a validated problem pack when the user requests import. Existing keys are skipped."""
    return request_api("?apply=true", pack)


if __name__ == "__main__":
    server.run(transport="stdio")
