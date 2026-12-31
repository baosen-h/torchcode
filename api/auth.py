"""Invite-only accounts and database-backed browser sessions."""

from dataclasses import dataclass
from email.message import EmailMessage
from hashlib import scrypt, sha256
from hmac import compare_digest, new as hmac_new
from io import BytesIO
import os
import secrets
import smtplib
import ssl
import tempfile
import time
from typing import Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from PIL import Image, ImageOps
from pydantic import BaseModel, Field, SecretStr
from starlette.concurrency import run_in_threadpool

from api.library import LibraryStore


SESSION_COOKIE = "torchcode_session"
WISH_REVIEW_PATH = "/api/wish-review"
WISH_REVIEW_PREFIX = "tc_review_"
SESSION_LIFETIME = 14 * 86400
INVITE_LIFETIME = 7 * 86400
EMAIL_CODE_LIFETIME = 10 * 60
EMAIL_CODE_COOLDOWN = 60
EMAIL_CODE_MAX_ATTEMPTS = 5
ATTEMPT_WINDOW = 600
MAX_AVATAR_BYTES = 5 * 1024 * 1024
MAX_AVATAR_PIXELS = 16_000_000
AVATAR_SIZE = (256, 256)
LOOPBACK = {"localhost", "127.0.0.1", "::1"}
Role = Literal["owner", "member"]


@dataclass(frozen=True)
class Account:
    id: str
    email: str
    role: Literal["owner", "member", "guest"]
    avatar_revision: str | None = None


class Login(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: SecretStr = Field(min_length=1, max_length=128)


class Registration(Login):
    password: SecretStr = Field(min_length=10, max_length=128)
    invite: SecretStr = Field(min_length=1, max_length=128)
    verification_code: str = Field(pattern=r"^[0-9]{6}$")


class EmailCodeRequest(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    purpose: Literal["register", "login"]
    invite: SecretStr | None = Field(default=None, min_length=1, max_length=128)


class EmailCodeLogin(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    verification_code: str = Field(pattern=r"^[0-9]{6}$")


class AuthRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def handle(request):
            try:
                return await handler(request)
            except RequestValidationError:
                return JSONResponse({"detail": "请检查邮箱、密码和邀请码。"}, status_code=422)

        return handle


def normalize_email(value):
    email = value.strip().lower()
    local, separator, domain = email.rpartition("@")
    if not separator or not local or "@" in local or "." not in domain or any(
            not label or label.startswith("-") or label.endswith("-") or not label.replace("-", "").isalnum()
            for label in domain.split(".")) or any(character.isspace() or ord(character) < 33 for character in local):
        raise ValueError("请输入有效的邮箱地址。")
    return email


def send_email_code(email, code, purpose):
    host = os.environ.get("TORCHCODE_SMTP_HOST", "").strip()
    sender = os.environ.get("TORCHCODE_SMTP_FROM", "").strip()
    username = os.environ.get("TORCHCODE_SMTP_USERNAME", "").strip()
    password = os.environ.get("TORCHCODE_SMTP_PASSWORD", "")
    if not host or not sender or not username or not password:
        raise ValueError("SMTP settings are incomplete")
    port = int(os.environ.get("TORCHCODE_SMTP_PORT", "587"))
    message = EmailMessage()
    message["Subject"] = "TorchCode email verification"
    message["From"] = sender
    message["To"] = email
    action = "complete registration" if purpose == "register" else "sign in"
    message.set_content(f"Use this code to {action}: {code}\n\nThe code expires in 10 minutes.")
    context = ssl.create_default_context()
    if port == 465:
        with smtplib.SMTP_SSL(host, port, timeout=15, context=context) as client:
            client.login(username, password)
            client.send_message(message)
        return
    with smtplib.SMTP(host, port, timeout=15) as client:
        client.starttls(context=context)
        client.login(username, password)
        client.send_message(message)


def configured_origin(name):
    value = os.environ.get(name, "").rstrip("/")
    if not value:
        return ""
    origin = urlsplit(value)
    if (not origin.hostname or origin.username or origin.password or origin.path or origin.query or origin.fragment
            or (origin.scheme != "https" and (origin.scheme != "http" or origin.hostname not in LOOPBACK))):
        raise ValueError(f"{name} must be an HTTPS origin or an HTTP loopback origin")
    return value


def digest(value):
    return sha256(value.encode()).hexdigest()


def password_hash(password, salt):
    return scrypt(password.get_secret_value().encode(), salt=salt, n=2**15, r=8, p=1, maxmem=64 * 1024**2)


def prepare_avatar(content):
    try:
        with Image.open(BytesIO(content), formats=("JPEG", "PNG", "WEBP")) as source:
            if source.width * source.height > MAX_AVATAR_PIXELS:
                raise ValueError("头像尺寸过大，请选择更小的图片。")
            image = ImageOps.exif_transpose(source).convert("RGBA")
            avatar = ImageOps.fit(image, AVATAR_SIZE, method=Image.Resampling.LANCZOS)
            output = BytesIO()
            avatar.save(output, format="PNG")
            return output.getvalue()
    except Image.DecompressionBombError as error:
        raise ValueError("头像尺寸过大，请选择更小的图片。") from error
    except (OSError, SyntaxError) as error:
        raise ValueError("请选择有效的 PNG、JPEG 或 WebP 图片。") from error


class AccountStore(LibraryStore):
    def initialize(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.connection() as database:
            database.executescript("""
                CREATE TABLE IF NOT EXISTS accounts (
                    id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL,
                    role TEXT NOT NULL CHECK(role IN ('owner', 'member')),
                    salt BLOB NOT NULL, password_hash BLOB NOT NULL
                );
                CREATE TABLE IF NOT EXISTS sessions (
                    digest TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
                    expires_at INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS sessions_by_account ON sessions(account_id);
                CREATE INDEX IF NOT EXISTS sessions_by_expiry ON sessions(expires_at);
                CREATE TABLE IF NOT EXISTS invitations (
                    digest TEXT PRIMARY KEY, role TEXT NOT NULL CHECK(role IN ('owner', 'member')),
                    email TEXT, expires_at INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS account_invitations (
                    account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
                    code TEXT NOT NULL UNIQUE, digest TEXT NOT NULL UNIQUE, expires_at INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS account_avatars (
                    account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
                    revision TEXT NOT NULL, content BLOB NOT NULL
                );
                CREATE TABLE IF NOT EXISTS auth_attempts (
                    bucket TEXT NOT NULL, attempted_at INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS auth_attempts_time ON auth_attempts(attempted_at);
                CREATE TABLE IF NOT EXISTS email_codes (
                    email TEXT NOT NULL, purpose TEXT NOT NULL CHECK(purpose IN ('register', 'login')),
                    code_digest TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
                    sent_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
                    PRIMARY KEY(email, purpose)
                );
            """)
        if os.name != "nt":
            os.chmod(self.path, 0o600)

    def invite(self, role, email=None):
        address = normalize_email(email) if email else None
        code = secrets.token_urlsafe(24)
        with self.connection() as database:
            database.execute("INSERT INTO invitations VALUES (?, ?, ?, ?)",
                             (digest(code), role, address, int(time.time()) + INVITE_LIFETIME))
        return code

    def request_email_code(self, email, purpose, invite=None):
        now = int(time.time())
        with self.connection() as database:
            database.execute("BEGIN IMMEDIATE")
            database.execute("DELETE FROM email_codes WHERE expires_at <= ?", (now,))
            if purpose == "login" and not database.execute("SELECT 1 FROM accounts WHERE email = ?", (email,)).fetchone():
                return None
            if purpose == "register":
                invite_digest = digest(invite.get_secret_value().strip()) if invite else ""
                row = database.execute("""SELECT email FROM invitations WHERE digest = ? AND expires_at > ?
                    UNION ALL SELECT NULL AS email FROM account_invitations WHERE digest = ? AND expires_at > ?""",
                    (invite_digest, now, invite_digest, now)).fetchone()
                if row is None or row["email"] not in (None, email):
                    raise HTTPException(400, "邀请码无效、已使用或已过期。")
                if database.execute("SELECT 1 FROM accounts WHERE email = ?", (email,)).fetchone():
                    raise HTTPException(409, "这个邮箱已注册，请登录。")
            previous = database.execute("SELECT sent_at FROM email_codes WHERE email = ? AND purpose = ?",
                                        (email, purpose)).fetchone()
            if previous and now - previous["sent_at"] < EMAIL_CODE_COOLDOWN:
                raise HTTPException(429, "验证码发送过于频繁，请稍后再试。")
            code = f"{secrets.randbelow(1_000_000):06d}"
            database.execute("""INSERT OR REPLACE INTO email_codes
                (email, purpose, code_digest, attempts, sent_at, expires_at) VALUES (?, ?, ?, 0, ?, ?)""",
                (email, purpose, self.email_code_digest(email, purpose, code), now, now + EMAIL_CODE_LIFETIME))
        try:
            send_email_code(email, code, purpose)
        except (OSError, smtplib.SMTPException, ValueError) as error:
            with self.connection() as database:
                database.execute("DELETE FROM email_codes WHERE email = ? AND purpose = ? AND sent_at = ?",
                                 (email, purpose, now))
            raise HTTPException(503, "验证码邮件发送失败，请检查邮件服务配置后重试。") from error

    def email_code_digest(self, email, purpose, code):
        key_path = self.path.with_suffix(".auth.key")
        if not key_path.exists():
            with tempfile.NamedTemporaryFile(dir=key_path.parent, delete=False) as secret_file:
                secret_file.write(secrets.token_bytes(32))
            try:
                os.link(secret_file.name, key_path)
            except FileExistsError:
                pass
            finally:
                os.unlink(secret_file.name)
        return hmac_new(key_path.read_bytes(), f"{email}:{purpose}:{code}".encode(), "sha256").hexdigest()

    def verify_email_code(self, database, email, purpose, code, now):
        row = database.execute("SELECT * FROM email_codes WHERE email = ? AND purpose = ?", (email, purpose)).fetchone()
        if row is None or row["expires_at"] <= now or row["attempts"] >= EMAIL_CODE_MAX_ATTEMPTS:
            raise HTTPException(400, "验证码无效或已过期，请重新获取。")
        candidate = self.email_code_digest(email, purpose, code)
        if not compare_digest(candidate, row["code_digest"]):
            database.execute("UPDATE email_codes SET attempts = attempts + 1 WHERE email = ? AND purpose = ?",
                             (email, purpose))
            database.commit()
            raise HTTPException(400, "验证码无效或已过期，请重新获取。")
        database.execute("DELETE FROM email_codes WHERE email = ? AND purpose = ?", (email, purpose))

    def limit_attempts(self, email):
        now = int(time.time())
        bucket = digest(email)
        with self.connection() as database:
            database.execute("BEGIN IMMEDIATE")
            database.execute("DELETE FROM auth_attempts WHERE attempted_at <= ?", (now - ATTEMPT_WINDOW,))
            total, matching = database.execute(
                "SELECT COUNT(*), COUNT(CASE WHEN bucket = ? THEN 1 END) FROM auth_attempts", (bucket,)
            ).fetchone()
            if total >= 120 or matching >= 12:
                raise HTTPException(429, "尝试次数过多，请稍后重试。")
            database.execute("INSERT INTO auth_attempts VALUES (?, ?)", (bucket, now))

    def register(self, email, password, invite, verification_code):
        invite_digest = digest(invite.get_secret_value().strip())
        salt = secrets.token_bytes(16)
        encoded = password_hash(password, salt)
        now = int(time.time())
        with self.connection() as database:
            database.execute("BEGIN IMMEDIATE")
            self.verify_email_code(database, email, "register", verification_code, now)
            row = database.execute("SELECT role, email FROM invitations WHERE digest = ? AND expires_at > ?",
                                   (invite_digest, now)).fetchone()
            if row is None:
                row = database.execute("""SELECT 'member' AS role, NULL AS email FROM account_invitations
                    WHERE digest = ? AND expires_at > ?""", (invite_digest, now)).fetchone()
            if row is None or row["email"] not in (None, email):
                raise HTTPException(400, "邀请码无效、已使用或已过期。")
            if database.execute("SELECT 1 FROM accounts WHERE email = ?", (email,)).fetchone():
                raise HTTPException(409, "这个邮箱已注册，请登录。")
            account = Account(secrets.token_hex(16), email, row["role"])
            database.execute("INSERT INTO accounts VALUES (?, ?, ?, ?, ?)",
                             (account.id, account.email, account.role, salt, encoded))
            database.execute("DELETE FROM invitations WHERE digest = ?", (invite_digest,))
            database.execute("DELETE FROM account_invitations WHERE digest = ?", (invite_digest,))
            self._create_personal_invitation(database, account.id, now)
            return account, self._issue_session(database, account.id)

    def _find_personal_invitation(self, database, account_id, now):
        row = database.execute("SELECT code, expires_at FROM account_invitations WHERE account_id = ? AND expires_at > ?",
                               (account_id, now)).fetchone()
        return dict(row) if row else None

    def _create_personal_invitation(self, database, account_id, now):
        code = secrets.token_urlsafe(24)
        expires_at = now + INVITE_LIFETIME
        database.execute("INSERT OR REPLACE INTO account_invitations VALUES (?, ?, ?, ?)",
                         (account_id, code, digest(code), expires_at))
        return {"code": code, "expires_at": expires_at}

    def personal_invitation(self, account_id):
        with self.connection() as database:
            return self._find_personal_invitation(database, account_id, int(time.time()))

    def issue_personal_invitation(self, account_id):
        with self.connection() as database:
            database.execute("BEGIN IMMEDIATE")
            now = int(time.time())
            return (self._find_personal_invitation(database, account_id, now)
                    or self._create_personal_invitation(database, account_id, now))

    def save_avatar(self, account_id, content):
        avatar = prepare_avatar(content)
        revision = secrets.token_hex(12)
        with self.connection() as database:
            database.execute("INSERT OR REPLACE INTO account_avatars VALUES (?, ?, ?)", (account_id, revision, avatar))
        return revision

    def avatar(self, account_id, revision):
        with self.connection() as database:
            row = database.execute("SELECT content FROM account_avatars WHERE account_id = ? AND revision = ?",
                                   (account_id, revision)).fetchone()
        return row["content"] if row else None

    def login(self, email, password):
        with self.connection() as database:
            row = database.execute("SELECT * FROM accounts WHERE email = ?", (email,)).fetchone()
        candidate = password_hash(password, row["salt"] if row else bytes(16))
        if not compare_digest(candidate, row["password_hash"] if row else bytes(64)) or row is None:
            raise HTTPException(401, "邮箱或密码不正确。")
        account = Account(row["id"], row["email"], row["role"])
        with self.connection() as database:
            return account, self._issue_session(database, account.id)

    def login_with_email_code(self, email, code):
        now = int(time.time())
        with self.connection() as database:
            database.execute("BEGIN IMMEDIATE")
            self.verify_email_code(database, email, "login", code, now)
            row = database.execute("SELECT id, email, role FROM accounts WHERE email = ?", (email,)).fetchone()
            if row is None:
                raise HTTPException(401, "邮箱或验证码不正确。")
            account = Account(row["id"], row["email"], row["role"])
            return account, self._issue_session(database, account.id)

    def _issue_session(self, database, account_id):
        token = secrets.token_urlsafe(32)
        now = int(time.time())
        database.execute("DELETE FROM sessions WHERE expires_at <= ?", (now,))
        database.execute("INSERT INTO sessions VALUES (?, ?, ?)", (digest(token), account_id, now + SESSION_LIFETIME))
        return token

    def session(self, token):
        if len(token) != 43:
            return None
        with self.connection() as database:
            row = database.execute("""SELECT a.id, a.email, a.role, avatar.revision AS avatar_revision FROM sessions s
                JOIN accounts a ON a.id = s.account_id LEFT JOIN account_avatars avatar ON avatar.account_id = a.id
                WHERE s.digest = ? AND s.expires_at > ?""",
                (digest(token), int(time.time()))).fetchone()
        return Account(**row) if row else None

    def logout(self, token):
        if len(token) == 43:
            with self.connection() as database:
                database.execute("DELETE FROM sessions WHERE digest = ?", (digest(token),))


def owner_required(path):
    return any(path == prefix or path.startswith(prefix + "/")
               for prefix in ("/api/environments", "/api/submit", "/api/problem-agent", "/api/library/migrate"))


def wish_review_key(request: Request) -> str | None:
    api_key = request.headers.get("x-api-key")
    authorization = request.headers.get("authorization", "").strip()
    if api_key is not None:
        return "" if authorization else api_key.strip()
    scheme, _, value = authorization.partition(" ")
    token = value.strip() if scheme.lower() == "bearer" else authorization
    return token if token.startswith(WISH_REVIEW_PREFIX) else None


def add_authentication(app, accounts, origin, guest_origin, current_workspace, workspace_for, wish_token=""):
    router = APIRouter(prefix="/api/auth", route_class=AuthRoute)
    secure_cookie = origin.startswith("https://")
    public_paths = {"/api/auth/session", "/api/auth/login", "/api/auth/login-code", "/api/auth/email-code",
                    "/api/auth/register", "/api/auth/logout", "/api/health", "/api/agent/manifest",
                    "/api/local-companion/script", "/api/local-companion/installer", WISH_REVIEW_PATH}

    @app.middleware("http")
    async def authenticate(request: Request, call_next):
        path = request.url.path.rstrip("/")
        request_origin = request.headers.get("origin")
        guest_host = urlsplit(guest_origin).netloc if guest_origin else ""
        forwarded_host = request.headers.get("x-forwarded-host", "").split(",", 1)[0].strip()
        is_guest_request = bool(guest_origin and (
            request.headers.get("x-torchcode-guest") == "1"
            or request_origin == guest_origin or request.url.netloc == guest_host or forwarded_host == guest_host
        ))
        changes_state = request.method not in {"GET", "HEAD", "OPTIONS"}
        is_review_list = request.method == "GET" and path == "/api/wishes" and wish_review_key(request) is not None
        if not is_review_list and wish_token and path.startswith("/api/wishes"):
            header = request.headers.get("authorization", "")
            supplied = header[7:].strip() if header[:7].lower() == "bearer " else ""
            if supplied and compare_digest(supplied.encode(), wish_token.encode()):
                request.state.account = Account("wish-agent", "本地 Agent", "owner")
                request.state.wish_agent = True
                response = await call_next(request)
                response.headers["Cache-Control"] = "private, no-store"
                return response
            if supplied:
                return JSONResponse({"detail": "许愿池令牌无效。"}, status_code=403)
        is_demo_allowed_write = (
            path.startswith("/api/submit/")
            or path == "/api/demo/presence"
            or path == "/api/demo/messages"
        )
        if is_guest_request and (path.startswith("/api/wishes") or path == WISH_REVIEW_PATH):
            return JSONResponse({"detail": "公开体验站不开放内部许愿池，请使用「交流与反馈」。"}, status_code=403)
        if is_guest_request and changes_state and not is_demo_allowed_write:
            return JSONResponse({"detail": "测试用户只能体验运行代码与交流反馈，不能更改题库或保存数据。"}, status_code=403)
        allowed_origins = {origin} | ({guest_origin} if is_guest_request and guest_origin else set())
        if changes_state and request_origin and request_origin not in allowed_origins:
            return JSONResponse({"detail": "请从当前 TorchCode 网站操作。"}, status_code=403)
        if changes_state and not request_origin and not is_guest_request:
            return JSONResponse({"detail": "请从当前 TorchCode 网站操作。"}, status_code=403)
        if is_guest_request and path.startswith("/api/auth/"):
            return JSONResponse({"detail": "测试用户不能登录或管理账号。"}, status_code=403)
        if is_review_list or path in public_paths:
            return await call_next(request)
        account = (Account("public-guest", "测试用户", "guest") if is_guest_request
                   else await run_in_threadpool(accounts.session, request.cookies.get(SESSION_COOKIE, "")))
        if account is None:
            return JSONResponse({"detail": "请先登录。"}, status_code=401)
        if owner_required(path) and account.role != "owner":
            if not (account.role == "guest" and path.startswith("/api/submit/")):
                return JSONResponse({"detail": "此功能仅供站点所有者使用。"}, status_code=403)
        if account.role == "guest" and path.startswith("/api/environments"):
            return JSONResponse({"detail": "测试用户不能访问运行环境。"}, status_code=403)
        if account.role == "guest" and path.startswith("/api/auth/profile"):
            return JSONResponse({"detail": "测试用户不能管理账号。"}, status_code=403)
        account_header = request.headers.get("x-torchcode-account")
        if not is_guest_request and (changes_state or account_header is not None) and account_header != account.id:
            return JSONResponse({"detail": "当前账号已切换，请重新打开页面。"}, status_code=409,
                                headers={"X-TorchCode-Account-Changed": "1"})
        request.state.account = account
        workspace = await run_in_threadpool(workspace_for, account)
        context_token = current_workspace.set(workspace)
        try:
            response = await call_next(request)
            response.headers["Cache-Control"] = "private, no-store"
            return response
        finally:
            current_workspace.reset(context_token)

    def open_session(response, credentials):
        account, token = credentials
        response.set_cookie(SESSION_COOKIE, token, max_age=SESSION_LIFETIME, httponly=True,
                            secure=secure_cookie, samesite="lax")
        response.headers["Cache-Control"] = "no-store"
        return account

    @router.post("/register", status_code=201)
    def register(body: Registration, response: Response):
        email = normalize_email(body.email)
        accounts.limit_attempts(email)
        return open_session(response, accounts.register(email, body.password, body.invite, body.verification_code))

    @router.post("/email-code")
    def email_code(body: EmailCodeRequest):
        email = normalize_email(body.email)
        accounts.limit_attempts(email)
        accounts.request_email_code(email, body.purpose, body.invite)
        return {"ok": True}

    @router.post("/login")
    def login(body: Login, response: Response):
        email = normalize_email(body.email)
        accounts.limit_attempts(email)
        return open_session(response, accounts.login(email, body.password))

    @router.post("/login-code")
    def login_code(body: EmailCodeLogin, response: Response):
        email = normalize_email(body.email)
        accounts.limit_attempts(email)
        return open_session(response, accounts.login_with_email_code(email, body.verification_code))

    @router.get("/session")
    def session(request: Request, response: Response):
        response.headers["Cache-Control"] = "no-store"
        return accounts.session(request.cookies.get(SESSION_COOKIE, ""))

    @router.get("/profile/invitation")
    def get_invitation(request: Request):
        return {"invitation": accounts.personal_invitation(request.state.account.id)}

    @router.post("/profile/invitation")
    def issue_invitation(request: Request):
        return {"invitation": accounts.issue_personal_invitation(request.state.account.id)}

    @router.put("/profile/avatar")
    async def upload_avatar(request: Request):
        content = bytearray()
        async for chunk in request.stream():
            if len(content) + len(chunk) > MAX_AVATAR_BYTES:
                raise HTTPException(413, "头像大小不能超过 5 MB。")
            content.extend(chunk)
        revision = await run_in_threadpool(accounts.save_avatar, request.state.account.id, bytes(content))
        return {"avatar_revision": revision}

    @router.get("/profile/avatar/{revision}")
    def get_avatar(revision: str, request: Request):
        avatar = accounts.avatar(request.state.account.id, revision)
        if avatar is None:
            raise HTTPException(404)
        return Response(avatar, media_type="image/png", headers={"X-Content-Type-Options": "nosniff"})

    @router.post("/logout")
    def logout(request: Request, response: Response):
        token = request.cookies.get(SESSION_COOKIE, "")
        account = accounts.session(token)
        if account and request.headers.get("x-torchcode-account") != account.id:
            raise HTTPException(409, "当前账号已切换，请重新打开页面。")
        accounts.logout(token)
        response.delete_cookie(SESSION_COOKIE, secure=secure_cookie, httponly=True, samesite="lax")
        response.headers["Cache-Control"] = "no-store"
        return {"ok": True}

    app.include_router(router)
