"""课表同步后端：网页版登录教务系统、抓取课表。

设计要点
- 每所学校都不用配置：前端传教务系统网址，后端自动判断是强智 jsxsd 还是 ASP.NET 门户。
- 账号密码只在这次请求里用，最多在本进程内存里留一个会话（用于复用 Cookie），
  不写磁盘、不写日志，进程重启即消失。
- 本服务同时托管网页（web/ 目录），iPhone 打开一个地址就能用。
"""
from __future__ import annotations

import hashlib
import logging
import re
import time
import uuid
from typing import Any
from urllib.parse import urlparse

import httpx
from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import captcha, config, grid, jwgl, jsxsd

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s - %(message)s")
logger = logging.getLogger("schedule-api")

app = FastAPI(title="课表同步后端", version=config.VERSION)
app.add_middleware(
    CORSMiddleware,
    allow_origins=config.CORS_ORIGINS or ["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

SESSIONS: dict[str, Any] = {}
PENDING_CAPTCHA: dict[str, dict[str, Any]] = {}


# --------------------------------------------------------------------------- #
# 请求模型
# --------------------------------------------------------------------------- #
class ProbeRequest(BaseModel):
    url: str


class SyncRequest(BaseModel):
    url: str
    username: str
    password: str
    system: str | None = Field(None, description="jsxsd / jwgl，留空自动判断")
    captchaToken: str | None = None
    captchaCode: str | None = None
    xn: str = ""
    xq: str = ""


class LogoutRequest(BaseModel):
    url: str
    username: str


# --------------------------------------------------------------------------- #
# 工具
# --------------------------------------------------------------------------- #
def _check_key(api_key: str | None) -> None:
    if config.API_KEY and api_key != config.API_KEY:
        raise HTTPException(status_code=401, detail="API Key 不正确")


def _normalize_url(raw: str) -> str:
    url = (raw or "").strip()
    if not url:
        raise ValueError("请填写教务系统网址")
    if not re.match(r"^https?://", url, re.I):
        url = "http://" + url
    parsed = urlparse(url)
    if not parsed.netloc:
        raise ValueError("网址格式不对，例如 jwxt.example.edu.cn")
    return url


def _session_key(url: str, username: str) -> str:
    return hashlib.sha256(f"{url}|{username}".encode("utf-8")).hexdigest()[:32]


def _drop(key: str) -> None:
    client = SESSIONS.pop(key, None)
    if client is not None:
        try:
            client.client.close()
        except Exception:
            pass


def _captcha_payload(token: str, image: bytes, hint: str) -> dict[str, Any]:
    import base64

    return {
        "ok": False,
        "needCaptcha": True,
        "captchaToken": token,
        "captchaImage": "data:image/jpeg;base64," + base64.b64encode(image).decode("ascii"),
        "hint": hint,
    }


def _new_token(key: str) -> str:
    token = uuid.uuid4().hex
    now = time.time()
    for old in [k for k, v in PENDING_CAPTCHA.items() if now - v["ts"] > config.CAPTCHA_TTL]:
        PENDING_CAPTCHA.pop(old, None)
    PENDING_CAPTCHA[token] = {"key": key, "ts": now}
    return token


def _detect(url: str, system: str | None) -> str:
    if system in ("jsxsd", "jwgl"):
        return system
    try:
        response = httpx.get(url, headers={"User-Agent": config.USER_AGENT},
                             timeout=config.HTTP_TIMEOUT, follow_redirects=True)
        html = response.text or ""
        final = str(response.url)
    except Exception as exc:
        raise ValueError(f"打不开这个网址：{exc}") from exc
    if jsxsd.JsxsdClient.matches(final, html):
        return "jsxsd"
    return "jwgl"


# --------------------------------------------------------------------------- #
# 接口
# --------------------------------------------------------------------------- #
@app.get("/api/health")
def health() -> dict[str, Any]:
    return {"ok": True, "version": config.VERSION, "ocr": captcha.ocr_available(),
            "sessions": len(SESSIONS), "time": int(time.time())}


@app.post("/api/probe")
def probe(body: ProbeRequest) -> dict[str, Any]:
    """打开网址看一眼是什么系统，顺便判断有没有验证码。"""
    try:
        url = _normalize_url(body.url)
    except ValueError as exc:
        return {"ok": False, "error": str(exc)}
    try:
        response = httpx.get(url, headers={"User-Agent": config.USER_AGENT},
                             timeout=config.HTTP_TIMEOUT, follow_redirects=True)
    except Exception as exc:
        return {"ok": False, "error": f"打不开这个网址：{exc}"}
    html = response.text or ""
    system = "jsxsd" if jsxsd.JsxsdClient.matches(str(response.url), html) else "jwgl"
    title = re.search(r"<title>(.*?)</title>", html, re.S | re.I)
    return {
        "ok": True,
        "system": system,
        "finalUrl": str(response.url),
        "title": (title.group(1).strip() if title else "")[:60],
        "hasCaptcha": bool(re.search(r"checkcode|verifycode|captcha|验证码", html, re.I)),
    }


@app.post("/api/sync")
def sync(body: SyncRequest, x_api_key: str | None = Header(default=None)) -> dict[str, Any]:
    _check_key(x_api_key)
    try:
        url = _normalize_url(body.url)
    except ValueError as exc:
        return {"ok": False, "error": str(exc), "errorCode": "bad_request"}

    username = (body.username or "").strip()
    password = body.password or ""
    if not username or not password:
        return {"ok": False, "error": "请填写学号和密码", "errorCode": "bad_request"}

    try:
        system = _detect(url, body.system)
    except ValueError as exc:
        return {"ok": False, "error": str(exc), "errorCode": "unreachable"}

    key = _session_key(url, username)
    client = SESSIONS.get(key)
    if client is None or not isinstance(client, (jsxsd.JsxsdClient, jwgl.JwglClient)) or client.password != password:
        client = jsxsd.JsxsdClient(url, username, password) if system == "jsxsd" else jwgl.JwglClient(url, username, password)
        SESSIONS[key] = client
    client.password = password

    if body.captchaCode and body.captchaToken:
        pending = PENDING_CAPTCHA.pop(body.captchaToken, None)
        if pending and pending["key"] == key:
            result = client.login(body.captchaCode)
        else:
            result = client.ensure_login()
    else:
        result = client.ensure_login()

    if result.status == jsxsd.Status.BAD_CAPTCHA:
        image = client.captcha_image or client.refresh_captcha()
        token = _new_token(key)
        return _captcha_payload(token, image, result.message or "请输入验证码")

    if result.status == jsxsd.Status.BAD_PASSWORD:
        _drop(key)
        return {"ok": False, "error": result.message or "账号或密码不正确", "errorCode": "bad_password"}

    if result.status != jsxsd.Status.OK:
        return {"ok": False, "error": result.message or "登录教务系统失败",
                "errorCode": "login_failed", "system": system}

    try:
        parsed = client.fetch()
    except Exception as exc:
        logger.warning("抓取课表失败：%s", exc)
        text = str(exc)
        code = "parse_failed"
        if "登录" in text:
            code = "session_lost"
            _drop(key)
        return {"ok": False, "error": text or "抓取课表失败", "errorCode": code, "system": system}

    courses = parsed["courses"]
    if not courses:
        return {
            "ok": False,
            "error": grid.describe_warning(parsed) or "没读到课程",
            "errorCode": "parse_failed",
            "system": system,
            "hint": "确认登录后能手动打开课表页；如果是新版页面，把课表页网址发我，我补解析规则",
        }

    for index, course in enumerate(courses):
        course["id"] = f"{course['name']}|{course['day']}|{course['start']}|{course['teacher']}|{index}"

    return {
        "ok": True,
        "system": system,
        "term": parsed["term"],
        "currentWeek": parsed["currentWeek"],
        "student": {"no": username, "name": parsed["student"]},
        "courses": courses,
        "counts": parsed["counts"],
        "fetchedAt": int(time.time()),
    }


@app.post("/api/logout")
def logout(body: LogoutRequest) -> dict[str, Any]:
    try:
        url = _normalize_url(body.url)
    except ValueError:
        return {"ok": True}
    _drop(_session_key(url, (body.username or "").strip()))
    return {"ok": True}


# --------------------------------------------------------------------------- #
# 静态网页（可选：把 web/ 一起部署时，一个地址全搞定）
# --------------------------------------------------------------------------- #
if config.WEB_DIR.exists():
    app.mount("/", StaticFiles(directory=str(config.WEB_DIR), html=True), name="web")
else:
    @app.get("/")
    def index() -> JSONResponse:
        return JSONResponse({"ok": True, "service": "课表同步后端", "version": config.VERSION,
                             "hint": "网页目录没找到，接口仍然可用：POST /api/sync"})