"""强智 jsxsd 门户适配（贵阳学院这类 /jsxsd/ 路径的教务系统）。"""
from __future__ import annotations

import base64
import re
import time
from dataclasses import dataclass, field
from typing import Any

import httpx

from . import captcha, config, grid


class Status:
    OK = "ok"
    BAD_CAPTCHA = "bad_captcha"
    BAD_PASSWORD = "bad_password"
    SESSION_LOST = "session_lost"
    UNKNOWN = "unknown"


@dataclass
class Result:
    status: str
    message: str = ""


@dataclass
class JsxsdClient:
    base_url: str
    username: str
    password: str
    client: httpx.Client = field(default=None)  # type: ignore[assignment]
    logged_in: bool = False
    last_active: float = 0.0
    captcha_image: bytes = b""
    last_error: str = ""

    def __post_init__(self) -> None:
        if self.client is None:
            self.client = httpx.Client(
                headers={"User-Agent": config.USER_AGENT,
                         "Accept-Language": "zh-CN,zh;q=0.9"},
                timeout=config.HTTP_TIMEOUT,
                follow_redirects=True,
            )
        self.root = self.base_url.rstrip("/")
        if not self.root.endswith("/jsxsd"):
            self.root = self.root + "/jsxsd"
        self.origin = re.sub(r"/jsxsd$", "", self.root)

    # ------------------------------------------------------------------ 探测
    @staticmethod
    def matches(base_url: str, html: str) -> bool:
        if "/jsxsd" in base_url:
            return True
        return "jsxsd" in (html or "").lower() or 'id="RANDOMCODE"' in (html or "")

    # ------------------------------------------------------------------ 登录
    def open_login(self) -> str:
        response = self.client.get(self.root + "/")
        response.raise_for_status()
        return response.text

    def refresh_captcha(self) -> bytes:
        response = self.client.get(self.root + "/verifycode.servlet", params={"t": f"{time.time():.6f}"})
        response.raise_for_status()
        self.captcha_image = response.content
        return self.captcha_image

    def submit(self, code: str) -> Result:
        data = {
            "loginMethod": "LoginToXk",
            "userAccount": self.username,
            "userPassword": "",
            "RANDOMCODE": code,
            "encoded": f"{_b64(self.username)}%%%{_b64(self.password)}",
        }
        try:
            response = self.client.post(
                self.root + "/xk/LoginToXk",
                data=data,
                headers={"Referer": self.root + "/", "Origin": self.origin},
            )
        except Exception as exc:
            return Result(Status.UNKNOWN, f"连接教务系统失败：{exc}")

        html = response.text or ""
        final_url = str(response.url)
        if "xsMain" in final_url or "xsMain" in html or "退出系统" in html or "注销" in html:
            self.logged_in = True
            self.last_active = time.time()
            return Result(Status.OK, "登录成功")

        message = _login_message(html)
        self.logged_in = False
        self.last_error = message
        if any(key in message for key in ("验证码", "校验码")):
            return Result(Status.BAD_CAPTCHA, message or "验证码错误")
        if any(key in message for key in ("密码", "用户名", "账号", "学号")) or "锁定" in message:
            return Result(Status.BAD_PASSWORD, message or "账号或密码错误")
        return Result(Status.UNKNOWN, message or "登录失败，教务系统没有返回明确原因")

    def login(self, code: str | None = None) -> Result:
        """code 为空时用 OCR 自动识别；识别不了返回 BAD_CAPTCHA 让用户手填。"""
        self.open_login()
        image = self.refresh_captcha()
        candidates = [code.strip()] if code else captcha.recognize(image)
        if not candidates:
            return Result(Status.BAD_CAPTCHA, "需要手动输入验证码")
        return self.submit(candidates[0])

    def ensure_login(self) -> Result:
        if self.logged_in and time.time() - self.last_active < config.SESSION_TTL:
            return Result(Status.OK, "会话有效")
        result = self.login()
        attempts = 1
        while result.status == Status.BAD_CAPTCHA and attempts < config.MAX_LOGIN_ATTEMPTS:
            if "手动" in result.message:
                break
            result = self.login()
            attempts += 1
        return result

    # ------------------------------------------------------------------ 课表
    def fetch(self) -> dict[str, Any]:
        html, url = self._fetch_schedule_html()
        parsed = grid.parse_page(html)
        parsed["sourceUrl"] = url
        return parsed

    def _fetch_schedule_html(self) -> tuple[str, str]:
        candidates = [
            "/xskbcx_cxXsKb.html",
            "/xskb_list.do",
            "/framework/xsMain.jsp",
            "/kbList.do",
        ]
        last_error = ""
        for path in candidates:
            try:
                response = self.client.get(self.root + path)
            except Exception as exc:
                last_error = f"{path} 请求失败：{exc}"
                continue
            html = response.text or ""
            if _looks_like_login(html):
                self.logged_in = False
                raise RuntimeError("登录状态已失效，请重新登录")
            parsed = grid.parse_page(html)
            if parsed["courses"]:
                return html, str(response.url)
            last_error = f"{path} 没解析到课程"
        if last_error.startswith("登录状态"):
            raise RuntimeError(last_error)
        # 最后兜底：抓入口页，交给上层报「没读到课程」
        response = self.client.get(self.root + "/framework/xsMain.jsp")
        return response.text or "", str(response.url)


def _b64(text: str) -> str:
    return base64.b64encode((text or "").encode("utf-8")).decode("ascii")


def _login_message(html: str) -> str:
    for pattern in (r'id="showMsg"[^>]*>(.*?)<', r'alert\("([^"]+)"\)', r"alert\('([^']+)'\)"):
        match = re.search(pattern, html or "", re.S)
        if match:
            text = re.sub(r"<[^>]+>", "", match.group(1)).replace("&nbsp;", " ").strip()
            if text:
                return text
    return ""


def _looks_like_login(html: str) -> bool:
    return 'id="RANDOMCODE"' in (html or "") and "用户登录" in (html or "")