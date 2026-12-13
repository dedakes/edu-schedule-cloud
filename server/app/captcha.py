"""验证码识别：有 ddddocr 就自动识别，没有就返回空列表让用户手填。"""
from __future__ import annotations

import logging
import threading

logger = logging.getLogger(__name__)

_ocr = None
_tried = False
_lock = threading.Lock()


def _get_ocr():
    global _ocr, _tried
    if _tried:
        return _ocr
    with _lock:
        if _tried:
            return _ocr
        _tried = True
        try:
            import ddddocr  # type: ignore

            _ocr = ddddocr.DdddOcr(show_ad=False)
            logger.info("验证码自动识别已启用（ddddocr）")
        except Exception as exc:  # 装不上不影响主流程
            logger.warning("ddddocr 不可用，改为手动输入验证码：%s", exc)
            _ocr = None
    return _ocr


def ocr_available() -> bool:
    return _get_ocr() is not None


def recognize(image_bytes: bytes) -> list[str]:
    """返回候选验证码（按可信度排序），识别不了返回空列表。"""
    engine = _get_ocr()
    if engine is None or not image_bytes:
        return []
    try:
        raw = engine.classification(image_bytes) or ""
    except Exception as exc:
        logger.warning("验证码识别失败：%s", exc)
        return []
    text = "".join(ch for ch in raw if ch.isalnum())
    if not text:
        return []
    return [text[:6]]