"""OAuth 2.1 + plain-text surgical GitHub Repo MCP server for autonomous Web AI collaboration.

Exposes:
- RFC 9728 / RFC 8414 OAuth 2.1 discovery endpoints (`/.well-known/oauth-*`)
- RFC 7591 Dynamic Client Registration (`POST /api/oauth/register`)
- Owner-gated PKCE authorization & token endpoints (`/api/oauth/authorize`, `/api/oauth/token`)
- Plain-text Streamable HTTP MCP server at `/api/repo-mcp` with line-range reads and
  surgical search-and-replace edits on `gemini/*` branches (avoiding EmbeddedResource bugs).
"""

from __future__ import annotations

import base64
from hashlib import sha256
from hmac import compare_digest
import html
import json
import os
import re
import secrets
import time
from typing import Any
from urllib.error import HTTPError
from urllib.parse import quote, urlencode, urlsplit
from urllib.request import Request as UrlRequest, urlopen

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from mcp.server.fastmcp import FastMCP
from mcp.server.transport_security import TransportSecuritySettings
from mcp.types import ToolAnnotations
from starlette.concurrency import run_in_threadpool

from api.auth import SESSION_COOKIE

DEFAULT_REPO = "baosen-h/torchcode"
ALLOWED_BRANCH_PREFIX = "gemini/"
ACCESS_TOKEN_TTL_SECONDS = 30 * 24 * 3600
REFRESH_TOKEN_TTL_SECONDS = 90 * 24 * 3600
AUTH_CODE_TTL_SECONDS = 300
CONSENT_NONCE_TTL_SECONDS = 600
MAX_READ_LINES = 400
MAX_BATCH_READ_FILES = 8
MAX_BATCH_EDITS = 20
MAX_REPO_MCP_BYTES = 5 * 1024 * 1024
BRANCH_NAME_RE = re.compile(r"^gemini/[a-zA-Z0-9._/-]{1,80}$")
SAFE_PATH_RE = re.compile(r"^[a-zA-Z0-9._/@()\[\] -]{1,300}$")


def initialize_repo_mcp(store) -> None:
    with store.connection() as database:
        database.executescript(
            """
            CREATE TABLE IF NOT EXISTS repo_oauth_clients (
                client_id TEXT PRIMARY KEY,
                client_secret_hash TEXT NOT NULL DEFAULT '',
                client_name TEXT NOT NULL,
                redirect_uris_json TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS repo_oauth_nonces (
                nonce TEXT PRIMARY KEY,
                account_id TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                expires_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS repo_oauth_codes (
                code_hash TEXT PRIMARY KEY,
                client_id TEXT NOT NULL,
                redirect_uri TEXT NOT NULL,
                code_challenge TEXT NOT NULL,
                scope TEXT NOT NULL,
                expires_at INTEGER NOT NULL,
                used INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS repo_oauth_tokens (
                token_hash TEXT PRIMARY KEY,
                refresh_hash TEXT NOT NULL UNIQUE,
                client_id TEXT NOT NULL,
                scope TEXT NOT NULL,
                expires_at INTEGER NOT NULL,
                refresh_expires_at INTEGER NOT NULL,
                created_at INTEGER NOT NULL
            );
            """
        )


def _sha256_hex(value: str) -> str:
    return sha256(value.encode("utf-8")).hexdigest()


def _pkce_s256(verifier: str) -> str:
    digest = sha256(verifier.encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")


def _validate_redirect_uri(uri: str) -> str:
    cleaned = (uri or "").strip()
    parsed = urlsplit(cleaned)
    if parsed.scheme == "https" and parsed.netloc:
        return cleaned
    if parsed.scheme == "http" and parsed.hostname in {"localhost", "127.0.0.1"}:
        return cleaned
    raise HTTPException(400, f"Invalid redirect_uri: {uri}")


def _validate_branch_name(branch: str) -> str:
    cleaned = (branch or "").strip()
    if not BRANCH_NAME_RE.fullmatch(cleaned) or ".." in cleaned or cleaned.endswith("/"):
        raise ValueError(f"Branch must start with '{ALLOWED_BRANCH_PREFIX}' and use safe characters: {branch}")
    return cleaned


def _validate_repo_path(path: str, *, allow_empty: bool = False) -> str:
    cleaned = (path or "").strip().lstrip("/")
    if not cleaned:
        if allow_empty:
            return ""
        raise ValueError("Repository file path cannot be empty.")
    if ".." in cleaned.split("/") or not SAFE_PATH_RE.fullmatch(cleaned):
        raise ValueError(f"Invalid repository path: {path}")
    return cleaned


class GitHubRepoClient:
    """Minimal GitHub REST API v3 client using stdlib urllib (zero extra dependencies)."""

    def __init__(self, token: str | None = None, repo: str | None = None):
        self._explicit_token = token
        self._explicit_repo = repo

    @property
    def repo(self) -> str:
        return (self._explicit_repo or os.environ.get("TORCHCODE_GITHUB_REPO") or DEFAULT_REPO).strip()

    @property
    def token(self) -> str:
        value = (self._explicit_token or os.environ.get("TORCHCODE_GITHUB_TOKEN") or "").strip()
        if not value:
            raise ValueError("TORCHCODE_GITHUB_TOKEN is not configured on the TorchCode server.")
        return value

    def _request(self, method: str, api_path: str, payload: dict[str, Any] | None = None) -> Any:
        url = f"https://api.github.com{api_path}"
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
        req = UrlRequest(
            url,
            data=body,
            method=method,
            headers={
                "Authorization": f"Bearer {self.token}",
                "Accept": "application/vnd.github+json",
                "X-GitHub-Api-Version": "2022-11-28",
                "User-Agent": "TorchCode-Repo-MCP/1.0",
                **({"Content-Type": "application/json"} if body is not None else {}),
            },
        )
        try:
            with urlopen(req, timeout=25) as response:
                raw = response.read().decode("utf-8")
                return json.loads(raw) if raw.strip() else {}
        except HTTPError as error:
            detail = error.read().decode("utf-8", errors="replace")[:500]
            raise ValueError(f"GitHub API {method} {api_path} failed ({error.code}): {detail}") from error

    def list_dir(self, path: str = "", ref: str = "main") -> list[dict[str, Any]]:
        clean = _validate_repo_path(path, allow_empty=True)
        encoded = quote(clean, safe="/")
        api_path = f"/repos/{self.repo}/contents/{encoded}?ref={quote(ref, safe='')}" if clean else f"/repos/{self.repo}/contents?ref={quote(ref, safe='')}"
        data = self._request("GET", api_path)
        if isinstance(data, dict):
            return [{"name": data["name"], "path": data["path"], "type": data["type"], "size": data.get("size", 0)}]
        return [
            {"name": item["name"], "path": item["path"], "type": item["type"], "size": item.get("size", 0)}
            for item in data
        ]

    def read_file(self, path: str, ref: str = "main") -> dict[str, Any]:
        clean = _validate_repo_path(path)
        encoded = quote(clean, safe="/")
        data = self._request("GET", f"/repos/{self.repo}/contents/{encoded}?ref={quote(ref, safe='')}")
        if not isinstance(data, dict) or data.get("type") != "file":
            raise ValueError(f"Path is not a file: {clean}")
        raw_content = data.get("content", "")
        if data.get("encoding") == "base64":
            text = base64.b64decode(raw_content).decode("utf-8")
        else:
            # Large files (>1 MB) can be fetched via Git Blobs API by SHA.
            blob = self._request("GET", f"/repos/{self.repo}/git/blobs/{data['sha']}")
            text = base64.b64decode(blob.get("content", "")).decode("utf-8")
        return {"path": data["path"], "sha": data["sha"], "size": data.get("size", len(text)), "text": text}

    def search_code(self, query: str, path_prefix: str = "") -> list[dict[str, Any]]:
        q = f"{query.strip()} repo:{self.repo}"
        if path_prefix.strip():
            q += f" path:{path_prefix.strip().lstrip('/')}"
        data = self._request("GET", f"/search/code?q={quote(q)}&per_page=20")
        return [
            {"path": item["path"], "name": item["name"], "sha": item.get("sha", "")}
            for item in data.get("items", [])
        ]

    def branch_exists(self, branch: str) -> bool:
        clean_branch = _validate_branch_name(branch)
        try:
            self._request("GET", f"/repos/{self.repo}/git/ref/heads/{quote(clean_branch, safe='/')}")
            return True
        except ValueError:
            return False

    def create_branch(self, branch: str, from_ref: str = "main") -> dict[str, Any]:
        clean_branch = _validate_branch_name(branch)
        try:
            existing = self._request("GET", f"/repos/{self.repo}/git/ref/heads/{quote(clean_branch, safe='/')}")
            return {"branch": clean_branch, "sha": existing["object"]["sha"], "created": False}
        except ValueError:
            pass
        base = self._request("GET", f"/repos/{self.repo}/git/ref/heads/{quote(from_ref, safe='/')}")
        base_sha = base["object"]["sha"]
        created = self._request("POST", f"/repos/{self.repo}/git/refs", {"ref": f"refs/heads/{clean_branch}", "sha": base_sha})
        return {"branch": clean_branch, "sha": created["object"]["sha"], "created": True}

    def put_file(self, branch: str, path: str, content: str, commit_message: str, sha: str | None = None) -> dict[str, Any]:
        clean_branch = _validate_branch_name(branch)
        clean_path = _validate_repo_path(path)
        if sha is None:
            try:
                sha = self.read_file(clean_path, ref=clean_branch)["sha"]
            except ValueError:
                sha = None
        payload: dict[str, Any] = {
            "message": commit_message.strip() or f"Update {clean_path}",
            "content": base64.b64encode(content.encode("utf-8")).decode("ascii"),
            "branch": clean_branch,
        }
        if sha:
            payload["sha"] = sha
        result = self._request("PUT", f"/repos/{self.repo}/contents/{quote(clean_path, safe='/')}", payload)
        return {
            "branch": clean_branch,
            "path": clean_path,
            "commit_sha": result["commit"]["sha"],
            "file_sha": result["content"]["sha"],
        }

    def commit_files(self, branch: str, files: dict[str, str], commit_message: str) -> dict[str, Any]:
        """Atomically commit multiple UTF-8 files to a gemini/* branch in one Git commit."""
        clean_branch = _validate_branch_name(branch)
        if not files:
            raise ValueError("No files to commit.")
        ref_data = self._request("GET", f"/repos/{self.repo}/git/ref/heads/{quote(clean_branch, safe='/')}")
        head_sha = ref_data["object"]["sha"]
        head_commit = self._request("GET", f"/repos/{self.repo}/git/commits/{head_sha}")
        base_tree_sha = head_commit["tree"]["sha"]
        tree_entries = []
        for path, content in files.items():
            clean_path = _validate_repo_path(path)
            blob = self._request(
                "POST",
                f"/repos/{self.repo}/git/blobs",
                {"content": base64.b64encode(content.encode("utf-8")).decode("ascii"), "encoding": "base64"},
            )
            tree_entries.append({"path": clean_path, "mode": "100644", "type": "blob", "sha": blob["sha"]})
        new_tree = self._request(
            "POST",
            f"/repos/{self.repo}/git/trees",
            {"base_tree": base_tree_sha, "tree": tree_entries},
        )
        new_commit = self._request(
            "POST",
            f"/repos/{self.repo}/git/commits",
            {
                "message": commit_message.strip() or f"Batch update ({len(files)} files)",
                "tree": new_tree["sha"],
                "parents": [head_sha],
            },
        )
        self._request(
            "PATCH",
            f"/repos/{self.repo}/git/refs/heads/{quote(clean_branch, safe='/')}",
            {"sha": new_commit["sha"], "force": False},
        )
        return {"branch": clean_branch, "commit_sha": new_commit["sha"], "files": sorted(files.keys())}

    def open_pr(self, branch: str, title: str, body: str = "", base: str = "main") -> dict[str, Any]:
        clean_branch = _validate_branch_name(branch)
        owner = self.repo.split("/", 1)[0]
        existing = self._request(
            "GET",
            f"/repos/{self.repo}/pulls?state=open&head={quote(f'{owner}:{clean_branch}')}&base={quote(base)}",
        )
        if existing:
            pr = existing[0]
            return {"number": pr["number"], "url": pr["html_url"], "state": pr["state"], "created": False}
        pr = self._request(
            "POST",
            f"/repos/{self.repo}/pulls",
            {"title": title.strip(), "body": body, "head": clean_branch, "base": base},
        )
        return {"number": pr["number"], "url": pr["html_url"], "state": pr["state"], "created": True}

    def get_pr_checks(self, pr_number: int) -> dict[str, Any]:
        pr = self._request("GET", f"/repos/{self.repo}/pulls/{int(pr_number)}")
        head_sha = pr["head"]["sha"]
        checks = self._request("GET", f"/repos/{self.repo}/commits/{head_sha}/check-runs")
        return {
            "number": pr["number"],
            "state": pr["state"],
            "merged": bool(pr.get("merged")),
            "mergeable": pr.get("mergeable"),
            "head_branch": pr["head"]["ref"],
            "head_sha": head_sha,
            "checks": [
                {
                    "name": run["name"],
                    "status": run["status"],
                    "conclusion": run["conclusion"],
                    "summary": (run.get("output") or {}).get("summary") or "",
                }
                for run in checks.get("check_runs", [])
            ],
        }

    def list_commits(self, branch: str = "main", limit: int = 10) -> list[dict[str, Any]]:
        count = max(1, min(30, int(limit)))
        items = self._request("GET", f"/repos/{self.repo}/commits?sha={quote(branch, safe='/')}&per_page={count}")
        return [
            {
                "sha": item["sha"][:8],
                "message": (item["commit"]["message"] or "").splitlines()[0],
                "date": item["commit"]["author"]["date"],
            }
            for item in items
        ]


def create_repo_mcp(store, accounts=None, public_origin: str | None = None, github_client: GitHubRepoClient | None = None):
    router = APIRouter()
    gh = github_client or GitHubRepoClient()
    resolved_origin = (public_origin or "").rstrip("/")

    def issuer_for(request: Request) -> str:
        if resolved_origin:
            return resolved_origin
        return str(request.base_url).rstrip("/")

    def protected_resource_metadata(request: Request) -> dict[str, Any]:
        issuer = issuer_for(request)
        return {
            "resource": f"{issuer}/api/repo-mcp",
            "authorization_servers": [issuer],
            "bearer_methods_supported": ["header"],
            "scopes_supported": ["repo:read", "repo:write"],
        }

    @router.get("/.well-known/oauth-protected-resource")
    @router.get("/.well-known/oauth-protected-resource/api/repo-mcp")
    def oauth_protected_resource(request: Request):
        return JSONResponse(protected_resource_metadata(request), headers={"Cache-Control": "no-store"})

    @router.get("/.well-known/oauth-authorization-server")
    @router.get("/.well-known/openid-configuration")
    def oauth_authorization_server(request: Request):
        issuer = issuer_for(request)
        return JSONResponse(
            {
                "issuer": issuer,
                "authorization_endpoint": f"{issuer}/api/oauth/authorize",
                "token_endpoint": f"{issuer}/api/oauth/token",
                "registration_endpoint": f"{issuer}/api/oauth/register",
                "response_types_supported": ["code"],
                "grant_types_supported": ["authorization_code", "refresh_token"],
                "code_challenge_methods_supported": ["S256"],
                "token_endpoint_auth_methods_supported": ["none", "client_secret_post", "client_secret_basic"],
                "scopes_supported": ["repo:read", "repo:write"],
            },
            headers={"Cache-Control": "no-store"},
        )

    @router.post("/api/oauth/register", status_code=201)
    async def oauth_register_client(request: Request):
        body = await request.json()
        raw_uris = body.get("redirect_uris")
        if not isinstance(raw_uris, list) or not raw_uris or len(raw_uris) > 10:
            raise HTTPException(400, "redirect_uris must be a non-empty list.")
        redirect_uris = [_validate_redirect_uri(str(uri)) for uri in raw_uris]
        client_name = str(body.get("client_name") or "MCP Client").strip()[:80] or "MCP Client"
        auth_method = str(body.get("token_endpoint_auth_method") or "none").strip()
        if auth_method not in {"none", "client_secret_post", "client_secret_basic"}:
            auth_method = "none"
        client_id = "tc_client_" + secrets.token_hex(16)
        client_secret = ""
        secret_hash = ""
        if auth_method != "none":
            client_secret = "tc_secret_" + secrets.token_urlsafe(32)
            secret_hash = _sha256_hex(client_secret)
        now = int(time.time())
        with store.connection() as database:
            database.execute(
                "INSERT INTO repo_oauth_clients (client_id, client_secret_hash, client_name, redirect_uris_json, created_at) VALUES (?, ?, ?, ?, ?)",
                (client_id, secret_hash, client_name, json.dumps(redirect_uris), now),
            )
        response = {
            "client_id": client_id,
            "client_id_issued_at": now,
            "client_name": client_name,
            "redirect_uris": redirect_uris,
            "grant_types": ["authorization_code", "refresh_token"],
            "response_types": ["code"],
            "token_endpoint_auth_method": auth_method,
        }
        if client_secret:
            response["client_secret"] = client_secret
            response["client_secret_expires_at"] = 0
        return JSONResponse(response, status_code=201)

    def _owner_account(request: Request):
        if accounts is None:
            return type("LocalOwner", (), {"id": "local-owner", "email": "owner@local", "role": "owner"})()
        account = accounts.session(request.cookies.get(SESSION_COOKIE, ""))
        if account is None or account.role != "owner":
            return None
        return account

    def _render_oauth_page(title: str, body_html: str, status_code: int = 200) -> HTMLResponse:
        page = (
            "<!doctype html><html lang='zh-CN'><head><meta charset='utf-8'/>"
            "<meta name='viewport' content='width=device-width,initial-scale=1'/>"
            f"<title>{html.escape(title)} · TorchCode</title>"
            "<style>"
            "body{margin:0;min-height:100vh;display:grid;place-items:center;background:#16161a;color:#ececf1;font-family:system-ui,-apple-system,sans-serif;padding:24px;}"
            ".card{width:min(440px,100%);background:#202026;border:1px solid #35353e;border-radius:14px;padding:26px;box-shadow:0 16px 40px #0006;}"
            "h1{margin:0 0 10px;font-size:20px;color:#fff;}p{color:#b4b4c0;font-size:14px;line-height:1.6;margin:8px 0;}"
            ".meta{background:#18181d;border:1px solid #2e2e36;border-radius:10px;padding:12px 14px;margin:16px 0;font-size:13px;}"
            ".meta div{margin:4px 0;}strong{color:#f4be8c;}"
            ".actions{display:flex;gap:10px;margin-top:20px;}"
            "button,a.btn{flex:1;display:inline-flex;align-items:center;justify-content:center;padding:10px 14px;border-radius:8px;font-size:14px;font-weight:600;text-decoration:none;cursor:pointer;border:1px solid #44444e;background:#2a2a32;color:#e6e6ee;}"
            ".primary{background:#ed8939;border-color:#ed8939;color:#1b140d;}"
            "</style></head><body><div class='card'>"
            f"<h1>{html.escape(title)}</h1>{body_html}</div></body></html>"
        )
        return HTMLResponse(page, status_code=status_code)

    @router.get("/api/oauth/authorize")
    def oauth_authorize_get(request: Request):
        params = request.query_params
        client_id = (params.get("client_id") or "").strip()
        redirect_uri = (params.get("redirect_uri") or "").strip()
        response_type = (params.get("response_type") or "").strip()
        code_challenge = (params.get("code_challenge") or "").strip()
        code_challenge_method = (params.get("code_challenge_method") or "S256").strip()
        state = params.get("state") or ""
        scope = (params.get("scope") or "repo:read repo:write").strip()

        if response_type != "code":
            raise HTTPException(400, "Only response_type=code is supported.")
        if code_challenge_method != "S256" or not code_challenge:
            raise HTTPException(400, "PKCE S256 code_challenge is required.")

        with store.connection() as database:
            client = database.execute(
                "SELECT client_id, client_name, redirect_uris_json FROM repo_oauth_clients WHERE client_id = ?",
                (client_id,),
            ).fetchone()
        if client is None:
            raise HTTPException(400, "Unknown OAuth client_id.")
        registered_uris = json.loads(client["redirect_uris_json"])
        if redirect_uri not in registered_uris:
            raise HTTPException(400, "redirect_uri is not registered for this client.")

        owner = _owner_account(request)
        if owner is None:
            return _render_oauth_page(
                "需要站长账号登录",
                "<p>请先在同一浏览器中登录你的 <strong>TorchCode 站长账号</strong>，然后返回刷新本页面完成 MCP 授权。</p>"
                "<div class='actions'><a class='btn primary' href='/login' target='_blank' rel='noreferrer'>前往登录 TorchCode</a>"
                "<button type='button' onclick='location.reload()'>已登录，刷新授权</button></div>",
                status_code=401,
            )

        nonce = secrets.token_urlsafe(32)
        payload = {
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "code_challenge": code_challenge,
            "state": state,
            "scope": scope,
        }
        now = int(time.time())
        with store.connection() as database:
            database.execute("DELETE FROM repo_oauth_nonces WHERE expires_at < ?", (now,))
            database.execute(
                "INSERT INTO repo_oauth_nonces (nonce, account_id, payload_json, expires_at) VALUES (?, ?, ?, ?)",
                (nonce, owner.id, json.dumps(payload), now + CONSENT_NONCE_TTL_SECONDS),
            )

        client_name_esc = html.escape(client["client_name"])
        repo_esc = html.escape(gh.repo)
        scope_esc = html.escape(scope)
        return _render_oauth_page(
            "授权连接 TorchCode Repo MCP",
            f"<p><strong>{client_name_esc}</strong> 请求访问你的 TorchCode 仓库 MCP 服务：</p>"
            f"<div class='meta'><div>目标仓库：<strong>{repo_esc}</strong></div>"
            f"<div>权限范围：<strong>{scope_esc}</strong>（仅允许写 <code>gemini/*</code> 分支并提 PR）</div>"
            f"<div>当前账号：<strong>{html.escape(owner.email)}</strong></div></div>"
            "<form method='post' action='/api/oauth/authorize'>"
            f"<input type='hidden' name='nonce' value='{html.escape(nonce)}'/>"
            "<div class='actions'>"
            "<button type='submit' name='decision' value='deny'>拒绝</button>"
            "<button type='submit' name='decision' value='approve' class='primary'>确认授权</button>"
            "</div></form>",
        )

    @router.post("/api/oauth/authorize")
    async def oauth_authorize_post(request: Request):
        owner = _owner_account(request)
        if owner is None:
            raise HTTPException(401, "Owner login required.")
        form = await request.form()
        nonce = str(form.get("nonce") or "").strip()
        decision = str(form.get("decision") or "").strip()
        now = int(time.time())
        with store.connection() as database:
            row = database.execute(
                "SELECT account_id, payload_json, expires_at FROM repo_oauth_nonces WHERE nonce = ?",
                (nonce,),
            ).fetchone()
            if row is not None:
                database.execute("DELETE FROM repo_oauth_nonces WHERE nonce = ?", (nonce,))
        if row is None or row["expires_at"] < now or row["account_id"] != owner.id:
            raise HTTPException(400, "授权会话已过期，请从客户端重新发起连接。")
        payload = json.loads(row["payload_json"])
        redirect_uri = payload["redirect_uri"]
        state = payload["state"]

        if decision != "approve":
            query = urlencode({"error": "access_denied", **({"state": state} if state else {})})
            sep = "&" if "?" in redirect_uri else "?"
            return RedirectResponse(f"{redirect_uri}{sep}{query}", status_code=302)

        code = "tcc_" + secrets.token_urlsafe(32)
        with store.connection() as database:
            database.execute("DELETE FROM repo_oauth_codes WHERE expires_at < ?", (now,))
            database.execute(
                "INSERT INTO repo_oauth_codes (code_hash, client_id, redirect_uri, code_challenge, scope, expires_at, used) VALUES (?, ?, ?, ?, ?, ?, 0)",
                (_sha256_hex(code), payload["client_id"], redirect_uri, payload["code_challenge"], payload["scope"], now + AUTH_CODE_TTL_SECONDS),
            )
        query = urlencode({"code": code, **({"state": state} if state else {})})
        sep = "&" if "?" in redirect_uri else "?"
        return RedirectResponse(f"{redirect_uri}{sep}{query}", status_code=302)

    @router.post("/api/oauth/token")
    async def oauth_token(request: Request):
        content_type = (request.headers.get("content-type") or "").lower()
        if "application/json" in content_type:
            body = await request.json()
        else:
            form = await request.form()
            body = dict(form)

        grant_type = str(body.get("grant_type") or "").strip()
        client_id = str(body.get("client_id") or "").strip()
        client_secret = str(body.get("client_secret") or "").strip()
        auth_header = request.headers.get("authorization") or ""
        if auth_header.lower().startswith("basic "):
            try:
                decoded = base64.b64decode(auth_header[6:].strip()).decode("utf-8")
                basic_id, _, basic_secret = decoded.partition(":")
                client_id = client_id or basic_id
                client_secret = client_secret or basic_secret
            except Exception:
                raise HTTPException(401, "Invalid Basic authorization header.")

        now = int(time.time())
        with store.connection() as database:
            client = database.execute(
                "SELECT client_id, client_secret_hash FROM repo_oauth_clients WHERE client_id = ?",
                (client_id,),
            ).fetchone()
            if client is None:
                return JSONResponse({"error": "invalid_client"}, status_code=401)
            if client["client_secret_hash"] and not compare_digest(client["client_secret_hash"], _sha256_hex(client_secret)):
                return JSONResponse({"error": "invalid_client"}, status_code=401)

            if grant_type == "authorization_code":
                code = str(body.get("code") or "").strip()
                redirect_uri = str(body.get("redirect_uri") or "").strip()
                code_verifier = str(body.get("code_verifier") or "").strip()
                code_row = database.execute(
                    "SELECT code_hash, client_id, redirect_uri, code_challenge, scope, expires_at, used FROM repo_oauth_codes WHERE code_hash = ?",
                    (_sha256_hex(code),),
                ).fetchone()
                if (
                    code_row is None or code_row["used"] or code_row["expires_at"] < now
                    or code_row["client_id"] != client_id or code_row["redirect_uri"] != redirect_uri
                ):
                    return JSONResponse({"error": "invalid_grant"}, status_code=400)
                if not code_verifier or not compare_digest(_pkce_s256(code_verifier), code_row["code_challenge"]):
                    return JSONResponse({"error": "invalid_grant", "error_description": "PKCE verification failed."}, status_code=400)
                database.execute("UPDATE repo_oauth_codes SET used = 1 WHERE code_hash = ?", (code_row["code_hash"],))
                scope = code_row["scope"]
            elif grant_type == "refresh_token":
                refresh_token = str(body.get("refresh_token") or "").strip()
                tok_row = database.execute(
                    "SELECT token_hash, client_id, scope, refresh_expires_at FROM repo_oauth_tokens WHERE refresh_hash = ?",
                    (_sha256_hex(refresh_token),),
                ).fetchone()
                if tok_row is None or tok_row["client_id"] != client_id or tok_row["refresh_expires_at"] < now:
                    return JSONResponse({"error": "invalid_grant"}, status_code=400)
                database.execute("DELETE FROM repo_oauth_tokens WHERE token_hash = ?", (tok_row["token_hash"],))
                scope = tok_row["scope"]
            else:
                return JSONResponse({"error": "unsupported_grant_type"}, status_code=400)

            access_token = "tcr_" + secrets.token_urlsafe(32)
            new_refresh = "tcrr_" + secrets.token_urlsafe(32)
            database.execute(
                "INSERT INTO repo_oauth_tokens (token_hash, refresh_hash, client_id, scope, expires_at, refresh_expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (
                    _sha256_hex(access_token),
                    _sha256_hex(new_refresh),
                    client_id,
                    scope,
                    now + ACCESS_TOKEN_TTL_SECONDS,
                    now + REFRESH_TOKEN_TTL_SECONDS,
                    now,
                ),
            )

        return JSONResponse(
            {
                "access_token": access_token,
                "token_type": "Bearer",
                "expires_in": ACCESS_TOKEN_TTL_SECONDS,
                "refresh_token": new_refresh,
                "scope": scope,
            },
            headers={"Cache-Control": "no-store"},
        )

    public_host = urlsplit(resolved_origin).netloc if resolved_origin else ""
    allowed_hosts = ["127.0.0.1:*", "localhost:*", "127.0.0.1", "localhost", "testserver"]
    allowed_origins = ["http://127.0.0.1:*", "http://localhost:*", "https://gemini.google.com"]
    if public_host:
        allowed_hosts.append(public_host)
        allowed_origins.append(resolved_origin)
    security = TransportSecuritySettings(allowed_hosts=allowed_hosts, allowed_origins=allowed_origins)
    mcp = FastMCP(
        "TorchCode Repo",
        instructions=(
            "You are the TorchCode Co-Developer for baosen-h/torchcode (Next.js + FastAPI + SQLite/LadybugDB). "
            "Minimize tool calls to fit within a single turn: call get_project_context() once, read multiple files at once "
            "with read_files_batch(), apply all code edits + docs/changes/<id>.json + docs/HANDOFF.md atomically in one "
            "commit with apply_edits_on_branch() (auto-creates gemini/<topic>), and call open_pull_request() "
            "(green CI auto-merges into main and deploys to VPS with zero manual clicks). Never write secrets or push to main."
        ),
        streamable_http_path="/",
        json_response=True,
        stateless_http=True,
        transport_security=security,
    )
    mcp_app = mcp.streamable_http_app()

    @mcp.tool(annotations=ToolAnnotations(readOnlyHint=True, openWorldHint=False))
    def get_project_context(ref: str = "main") -> dict[str, Any]:
        """Load AGENTS.md, docs/COLLABORATION_STANDARD.md, docs/HANDOFF.md (top 80 lines), and latest 5 commits in one call."""
        context_files: dict[str, str] = {}
        for doc_path, limit in (
            ("AGENTS.md", 120),
            ("docs/COLLABORATION_STANDARD.md", 120),
            ("docs/HANDOFF.md", 80),
        ):
            try:
                raw_lines = gh.read_file(doc_path, ref=ref)["text"].splitlines()
                context_files[doc_path] = "\n".join(raw_lines[:limit])
            except Exception as exc:
                context_files[doc_path] = f"<unavailable: {exc}>"
        return {
            "repo": gh.repo,
            "ref": ref,
            "files": context_files,
            "recent_commits": gh.list_commits(ref, limit=5),
        }

    @mcp.tool(annotations=ToolAnnotations(readOnlyHint=True, openWorldHint=False))
    def list_repo_files(path: str = "", ref: str = "main") -> dict[str, Any]:
        """List files and directories inside the TorchCode GitHub repository as plain JSON."""
        return {"repo": gh.repo, "ref": ref, "path": path, "entries": gh.list_dir(path, ref)}

    @mcp.tool(annotations=ToolAnnotations(readOnlyHint=True, openWorldHint=False))
    def search_repo_code(query: str, path_prefix: str = "") -> dict[str, Any]:
        """Search code in the TorchCode repository and return matching file paths."""
        return {"repo": gh.repo, "query": query, "matches": gh.search_code(query, path_prefix)}

    @mcp.tool(annotations=ToolAnnotations(readOnlyHint=True, openWorldHint=False))
    def read_file_lines(path: str, start_line: int = 1, end_line: int = 250, ref: str = "main") -> dict[str, Any]:
        """Read a UTF-8 repository file by 1-based line range as plain numbered text (max 400 lines per call)."""
        file_data = gh.read_file(path, ref=ref)
        lines = file_data["text"].splitlines()
        total = len(lines)
        start = max(1, int(start_line))
        end = min(total, max(start, min(int(end_line), start + MAX_READ_LINES - 1)))
        numbered = "\n".join(f"{idx}: {lines[idx - 1]}" for idx in range(start, end + 1)) if total else ""
        return {
            "path": file_data["path"],
            "ref": ref,
            "sha": file_data["sha"],
            "total_lines": total,
            "start_line": start,
            "end_line": end,
            "has_more": end < total,
            "content": numbered,
        }

    @mcp.tool(annotations=ToolAnnotations(readOnlyHint=True, openWorldHint=False))
    def read_files_batch(paths: list[str], ref: str = "main") -> dict[str, Any]:
        """Read up to 8 repository files in ONE call. Each item is 'path' or 'path:start-end' (e.g. 'web/src/lib/i18n.tsx:1-250')."""
        if not isinstance(paths, list) or not paths:
            raise ValueError("paths must be a non-empty list of file path strings.")
        if len(paths) > MAX_BATCH_READ_FILES:
            raise ValueError(f"At most {MAX_BATCH_READ_FILES} files can be read per batch call.")
        results: list[dict[str, Any]] = []
        for raw_entry in paths:
            spec = str(raw_entry or "").strip()
            path, start_line, end_line = spec, 1, 250
            range_match = re.match(r"^(.*):(\d+)-(\d+)$", spec)
            if range_match:
                path = range_match.group(1).strip()
                start_line = int(range_match.group(2))
                end_line = int(range_match.group(3))
            try:
                results.append(read_file_lines(path, start_line=start_line, end_line=end_line, ref=ref))
            except Exception as exc:
                results.append({"path": path, "ref": ref, "error": str(exc)})
        return {"repo": gh.repo, "ref": ref, "count": len(results), "results": results}

    @mcp.tool(annotations=ToolAnnotations(readOnlyHint=True, openWorldHint=False))
    def list_recent_commits(branch: str = "main", limit: int = 10) -> dict[str, Any]:
        """List recent commits on a branch."""
        return {"repo": gh.repo, "branch": branch, "commits": gh.list_commits(branch, limit)}

    @mcp.tool(annotations=ToolAnnotations(destructiveHint=False, idempotentHint=True, openWorldHint=False))
    def create_branch(branch: str, from_ref: str = "main") -> dict[str, Any]:
        """Create a feature branch (must start with 'gemini/') from main or another ref."""
        return gh.create_branch(branch, from_ref=from_ref)

    @mcp.tool(annotations=ToolAnnotations(destructiveHint=False, idempotentHint=False, openWorldHint=False))
    def edit_file_on_branch(
        branch: str,
        path: str,
        target: str,
        replacement: str,
        commit_message: str,
        replace_all: bool = False,
    ) -> dict[str, Any]:
        """Surgically replace exact target text in a repository file on a gemini/* branch without full-file rewrite."""
        clean_branch = _validate_branch_name(branch)
        if not target:
            raise ValueError("target text cannot be empty.")
        file_data = gh.read_file(path, ref=clean_branch)
        text = file_data["text"]
        occurrences = text.count(target)
        if occurrences == 0:
            raise ValueError(f"target text not found in {path} on branch {clean_branch}.")
        if occurrences > 1 and not replace_all:
            raise ValueError(
                f"target text matched {occurrences} times in {path}; include more surrounding context or pass replace_all=true."
            )
        updated = text.replace(target, replacement) if replace_all else text.replace(target, replacement, 1)
        result = gh.put_file(clean_branch, path, updated, commit_message, sha=file_data["sha"])
        return {**result, "occurrences_replaced": occurrences if replace_all else 1}

    @mcp.tool(annotations=ToolAnnotations(destructiveHint=False, idempotentHint=True, openWorldHint=False))
    def write_file_on_branch(branch: str, path: str, content: str, commit_message: str) -> dict[str, Any]:
        """Create or update a file (e.g., docs/changes/<id>.json or docs/HANDOFF.md) on a gemini/* branch."""
        return gh.put_file(branch, path, content, commit_message)

    @mcp.tool(annotations=ToolAnnotations(destructiveHint=False, idempotentHint=False, openWorldHint=False))
    def apply_edits_on_branch(
        branch: str,
        edits_json: str,
        commit_message: str,
        from_ref: str = "main",
    ) -> dict[str, Any]:
        """Atomically apply up to 20 surgical edits or full-file writes in ONE commit on a gemini/* branch (auto-creates branch).

        `edits_json` must be a JSON array string where each object has `path` and either:
        - `content`: full UTF-8 file text to create or overwrite, OR
        - `target` + `replacement` (optional `replace_all: true`): exact surgical replacement.
        Multiple edits to the same file apply in order; if any target fails to match, nothing is committed.
        """
        clean_branch = _validate_branch_name(branch)
        try:
            edits = json.loads(edits_json)
        except json.JSONDecodeError as exc:
            raise ValueError(f"edits_json must be valid JSON array string: {exc}") from exc
        if not isinstance(edits, list) or not edits:
            raise ValueError("edits_json must decode to a non-empty JSON array.")
        if len(edits) > MAX_BATCH_EDITS:
            raise ValueError(f"At most {MAX_BATCH_EDITS} edits can be applied per batch call.")
        read_ref = clean_branch if gh.branch_exists(clean_branch) else from_ref
        buffers: dict[str, str] = {}
        summary: list[dict[str, Any]] = []
        for index, edit in enumerate(edits):
            if not isinstance(edit, dict):
                raise ValueError(f"Edit #{index + 1} must be an object.")
            clean_path = _validate_repo_path(str(edit.get("path") or ""))
            if "content" in edit and edit["content"] is not None:
                buffers[clean_path] = str(edit["content"])
                summary.append({"path": clean_path, "mode": "write", "occurrences_replaced": 1})
                continue
            target = str(edit.get("target") or "")
            if not target:
                raise ValueError(f"Edit #{index + 1} for {clean_path} requires non-empty 'target' or 'content'.")
            replacement = str(edit.get("replacement") if edit.get("replacement") is not None else "")
            replace_all = bool(edit.get("replace_all", False))
            if clean_path not in buffers:
                buffers[clean_path] = gh.read_file(clean_path, ref=read_ref)["text"]
            text = buffers[clean_path]
            occurrences = text.count(target)
            if occurrences == 0:
                raise ValueError(f"Edit #{index + 1}: target text not found in {clean_path} on ref {read_ref}.")
            if occurrences > 1 and not replace_all:
                raise ValueError(
                    f"Edit #{index + 1}: target text matched {occurrences} times in {clean_path}; include more context or pass replace_all=true."
                )
            buffers[clean_path] = text.replace(target, replacement) if replace_all else text.replace(target, replacement, 1)
            summary.append({"path": clean_path, "mode": "replace", "occurrences_replaced": occurrences if replace_all else 1})
        branch_info = gh.create_branch(clean_branch, from_ref=from_ref)
        committed = gh.commit_files(clean_branch, buffers, commit_message)
        return {
            "branch": clean_branch,
            "branch_created": bool(branch_info.get("created")),
            "commit_sha": committed["commit_sha"],
            "files_updated": summary,
        }

    @mcp.tool(annotations=ToolAnnotations(destructiveHint=False, idempotentHint=True, openWorldHint=False))
    def open_pull_request(branch: str, title: str, body: str = "", base: str = "main") -> dict[str, Any]:
        """Open a Pull Request from a gemini/* branch targeting main (triggers CI -> auto-merge -> VPS deploy)."""
        return gh.open_pr(branch, title, body=body, base=base)

    @mcp.tool(annotations=ToolAnnotations(readOnlyHint=True, openWorldHint=False))
    def get_pr_checks(pr_number: int) -> dict[str, Any]:
        """Read Pull Request state and GitHub Actions check conclusions."""
        return gh.get_pr_checks(pr_number)

    def _valid_bearer(authorization: str) -> bool:
        scheme, _, token = authorization.partition(" ")
        if scheme.lower() != "bearer" or not token.startswith("tcr_"):
            return False
        now = int(time.time())
        with store.connection() as database:
            row = database.execute(
                "SELECT 1 FROM repo_oauth_tokens WHERE token_hash = ? AND expires_at > ?",
                (_sha256_hex(token), now),
            ).fetchone()
        return row is not None

    async def authenticated_repo_mcp(scope, receive, send):
        request = Request(scope, receive)
        if not await run_in_threadpool(_valid_bearer, request.headers.get("authorization", "")):
            issuer = issuer_for(request)
            await JSONResponse(
                {"detail": "Valid OAuth Bearer token required for TorchCode Repo MCP."},
                status_code=401,
                headers={"WWW-Authenticate": f'Bearer resource_metadata="{issuer}/.well-known/oauth-protected-resource"'},
            )(scope, receive, send)
            return
        if request.method != "POST":
            await mcp_app(scope, receive, send)
            return
        body = bytearray()
        async for chunk in request.stream():
            if len(body) + len(chunk) > MAX_REPO_MCP_BYTES:
                await JSONResponse({"detail": "MCP request exceeds 5 MB."}, 413)(scope, receive, send)
                return
            body.extend(chunk)
        body_buffer = bytes(body)
        replayed = False

        async def replay():
            nonlocal replayed
            if replayed:
                return await receive()
            replayed = True
            return {"type": "http.request", "body": body_buffer, "more_body": False}

        await mcp_app(scope, replay, send)

    return router, mcp.session_manager, authenticated_repo_mcp
