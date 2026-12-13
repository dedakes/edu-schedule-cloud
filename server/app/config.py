"""运行配置。全部可用环境变量覆盖，默认值面向免费云平台。"""
from __future__ import annotations

import os
from pathlib import Path

VERSION = "1.0.0"

HTTP_TIMEOUT = float(os.getenv("HTTP_TIMEOUT", "20"))
MAX_LOGIN_ATTEMPTS = int(os.getenv("MAX_LOGIN_ATTEMPTS", "2"))
SESSION_TTL = int(os.getenv("SESSION_TTL", "1500"))
CAPTCHA_TTL = int(os.getenv("CAPTCHA_TTL", "180"))

USER_AGENT = os.getenv(
    "USER_AGENT",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36",
)

# 允许网页从这些来源调用；默认 *（本服务同时托管网页，同源时用不到 CORS）
CORS_ORIGINS = [x.strip() for x in os.getenv("CORS_ORIGINS", "*").split(",") if x.strip()]

# 可选：设置后请求需带 X-Api-Key
API_KEY = os.getenv("SCHEDULE_API_KEY", "")

# 静态网页目录（默认仓库里的 web/）
WEB_DIR = Path(os.getenv("WEB_DIR", Path(__file__).resolve().parents[2] / "web"))

# 抓取失败时保存原始页面的目录（不存任何账号密码）
DEBUG_DIR = Path(os.getenv("DEBUG_DIR", "/tmp/schedule-debug"))