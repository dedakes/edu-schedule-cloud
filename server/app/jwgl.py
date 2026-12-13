"""通用 ASP.NET 教务系统适配（现代教学管理信息系统这类 default2.aspx + __VIEWSTATE 的站）。

不需要为每所学校写死：读登录页的隐藏字段、按控件名猜账号/密码/验证码，
提交后跟着跳转走，再依次尝试常见的课表页地址，最后交给 grid 解析。
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import urljoin

import httpx
from bs4 import BeautifulSoup

from . import captcha, config, grid
from .jsxsd import Result, Status


@dataclass
class JwglClient:
    base_url: str
    username: str
    password: str
    client: httpx.Client = field(default=None)  # type: ignore[assignment]
    logged_in: bool = False
    captcha_image: bytes = b""
    login_url: str = ""
    form_action: str = ""
    captcha_url: str = ""
    last_error: str = ""

    def __post_init__(self) -> None:
        if self.client is None:
            self.client = httpx.Client(
                headers={"User-Agent": config.USER_AGENT,
                         "Accept-Language": "zh-CN,zh;q=0.9"},
                timeout=config.HTTP_TIMEOUT,
                follow_redirects=True,
            )
        self.root = self.base_url.rstrip("/") + "/"

    # ------------------------------------------------------------------ 探测
    @staticmethod
    def matches(html: str) -> bool:
        low = (html or "").lower()
        return "__viewstate" in low or "default2.aspx" in low or "txtusername" in low

    def probe(self) -> None:
        response = self.client.get(self.root)
        html = response.text or ""
        self.login_url = str(response.url)
        soup = BeautifulSoup(html, "lxml")
        form = _login_form(soup)
        if form is None:
            raise RuntimeError("页面上没找到登录表单")
        action = form.get("action") or ""
        self.form_action = urljoin(self.login_url, action) if action else self.login_url
        for img in soup.find_all("img"):
            src = img.get("src") or ""
            if re.search(r"checkcode|captcha|verify|code\.aspx", src, re.I):
                self.captcha_url = urljoin(self.login_url, src)
                break

    def refresh_captcha(self) -> bytes:
        if not self.captcha_url:
            return b""
        response = self.client.get(self.captcha_url)
        self.captcha_image = response.content
        return self.captcha_image

    # ------------------------------------------------------------------ 登录
    def login(self, code: str | None = None) -> Result:
        try:
            self.probe()
        except Exception as exc:
            return Result(Status.UNKNOWN, f"打开登录页失败：{exc}")

        page = self.client.get(self.login_url)
        soup = BeautifulSoup(page.text or "", "lxml")
        form = _login_form(soup)
        if form is None:
            return Result(Status.UNKNOWN, "登录页结构不认识，可能不需要登录或页面已改版")

        if self.captcha_url:
            image = self.refresh_captcha()
            candidates = [code.strip()] if code else captcha.recognize(image)
            if not candidates:
                return Result(Status.BAD_CAPTCHA, "需要手动输入验证码")
            code_value = candidates[0]
        else:
            code_value = ""

        data = _form_payload(form)
        _fill_credentials(data, self.username, self.password, code_value)

        try:
            response = self.client.post(self.form_action or self.login_url, data=data,
                                        headers={"Referer": self.login_url})
        except Exception as exc:
            return Result(Status.UNKNOWN, f"提交登录失败：{exc}")

        html = response.text or ""
        final_url = str(response.url)
        if _logged_in(html, final_url):
            self.logged_in = True
            return Result(Status.OK, "登录成功")

        message = _message_of(html) or _message_of_alert(page.text or "")
        self.last_error = message
        self.logged_in = False
        if any(key in message for key in ("验证码", "校验码")):
            return Result(Status.BAD_CAPTCHA, message or "验证码错误")
        if any(key in message for key in ("密码", "用户名", "账号", "学号")):
            return Result(Status.BAD_PASSWORD, message or "账号或密码错误")
        return Result(Status.UNKNOWN, message or "登录失败，教务系统没有返回明确原因")

    def ensure_login(self) -> Result:
        if self.logged_in:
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
        paths = [
            "/content_xs.aspx",
            f"/xskbcx.aspx?xh={self.username}",
            "/xskbcx.aspx",
            f"/xsgrkb.aspx?xh={self.username}",
            "/framework/xsMain.jsp",
            "/main.aspx",
        ]
        last_error = ""
        for path in paths:
            url = urljoin(self.root, path.lstrip("/"))
            try:
                response = self.client.get(url)
            except Exception as exc:
                last_error = f"{path} 请求失败：{exc}"
                continue
            html = response.text or ""
            parsed = grid.parse_page(html)
            if parsed["courses"]:
                parsed["sourceUrl"] = str(response.url)
                return parsed
            last_error = f"{path} 没解析到课程"
        # 兜底：从首页所有链接里找带「课表」的
        try:
            home = self.client.get(self.root)
            soup = BeautifulSoup(home.text or "", "lxml")
            for link in soup.find_all("a"):
                text = link.get_text(strip=True)
                if "课表" in text:
                    url = urljoin(str(home.url), link.get("href") or "")
                    response = self.client.get(url)
                    parsed = grid.parse_page(response.text or "")
                    if parsed["courses"]:
                        parsed["sourceUrl"] = str(response.url)
                        return parsed
        except Exception as exc:
            last_error = f"首页兜底失败：{exc}"

        raise RuntimeError(last_error or "没找到课表页")


# --------------------------------------------------------------------------- #
# 表单处理
# --------------------------------------------------------------------------- #
def _login_form(soup: BeautifulSoup):
    for form in soup.find_all("form"):
        if form.find("input", attrs={"type": "password"}):
            return form
    return None


def _form_payload(form) -> dict[str, str]:
    data: dict[str, str] = {}
    for element in form.find_all(["input", "select", "textarea"]):
        name = element.get("name")
        if not name:
            continue
        tag = element.name
        if tag == "input":
            kind = (element.get("type") or "text").lower()
            if kind in ("submit", "button", "reset", "image", "file"):
                continue
            if kind in ("checkbox", "radio") and not element.has_attr("checked"):
                continue
            data[name] = element.get("value") or ""
        elif tag == "select":
            option = element.find("option", selected=True) or element.find("option")
            data[name] = (option.get("value") if option else "") or ""
        else:
            data[name] = element.get_text() or ""
    return data


USER_HINTS = ("txtusername", "username", "userid", "user_name", "account", "yhm", "xh")
PASS_HINTS = ("textbox2", "password", "passwd", "pwd", "mm")
CODE_HINTS = ("txtsecretcode", "secretcode", "captcha", "checkcode", "yzm", "code")
SUBMIT_HINTS = ("button1", "btnlogin", "login", "submit")


def _fill_credentials(data: dict[str, str], username: str, password: str, code: str) -> None:
    used: set[str] = set()

    def pick(hints, value: str, skip_type_password: bool = False) -> bool:
        for name in data:
            low = name.lower()
            if name in used:
                continue
            if any(hint in low for hint in hints):
                if skip_type_password and "password" in low:
                    continue
                data[name] = value
                used.add(name)
                return True
        return False

    pick(USER_HINTS, username)
    pick(PASS_HINTS, password)
    if code:
        pick(CODE_HINTS, code)
    pick(SUBMIT_HINTS, "")


def _logged_in(html: str, final_url: str) -> bool:
    low = (html or "").lower()
    url = (final_url or "").lower()
    if any(key in url for key in ("xs_main", "main.aspx", "index.aspx", "framework")):
        return True
    if any(key in html for key in ("退出", "注销", "安全退出")):
        return True
    if "default2.aspx" in url and "验证码" in html:
        return False
    if "hidden" in low and "txtusername" not in low and "default2" not in url:
        return True
    return False


def _message_of(html: str) -> str:
    soup = BeautifulSoup(html or "", "lxml")
    for selector in ("#lblMsg", "#Label1", "#messagediv", ".error", "#divError"):
        node = soup.select_one(selector)
        if node:
            text = node.get_text(" ", strip=True)
            if text:
                return text
    match = re.search(r"alert\s*\(\s*['\"]([^'\"]+)['\"]", html or "")
    return match.group(1).strip() if match else ""


def _message_of_alert(html: str) -> str:
    match = re.search(r"alert\s*\(\s*['\"]([^'\"]+)['\"]", html or "")
    return match.group(1).strip() if match else ""