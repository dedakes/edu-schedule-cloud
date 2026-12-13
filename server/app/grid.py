"""课表页面解析：同时支持「竖表」（表头是星期）和「横表」（行是星期）。

两条路径都产出同一种结构：
    {name, teacher, location, day, start, end, weeks, weekText}
解析完比较哪条路径读出的课更多，取多的那份（和安卓版 DumpAnalysis.fromGrid 一个思路）。
"""
from __future__ import annotations

import re
from typing import Any

from bs4 import BeautifulSoup

WEEKDAY_MAP = {"一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "日": 7, "天": 7}
WEEKDAY_TEXT = ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"]

SECTION_SEP_RE = re.compile(r"[-—_=]{4,}")
WEEKDAY_RE = re.compile(r"(?:星期|周)\s*([一二三四五六日天])")
SECTION_HEAD_RE = re.compile(r"^\s*第?\s*(\d{1,2})\s*(?:[-~—－]\s*(\d{1,2}))?\s*节")
LOCATION_RE = re.compile(r"(楼|室|馆|场|中心|实验|机房|校区|教\d|[A-Ea-e]\d{2,})")
LABELS = {
    "课程", "课程名称", "课名", "教师", "老师", "任课教师", "授课教师", "教室", "地点",
    "上课地点", "场地", "时间", "周次", "节次", "备注", "班级", "星期", "节",
}
TIME_BUCKETS = ("早晨", "上午", "中午", "午间", "下午", "傍晚", "晚上")
TERM_RE = re.compile(r"(20\d{2}-20\d{2})\s*学年\s*第?\s*([一二三四1-4])\s*学期")
CURRENT_WEEK_RE = re.compile(r"第\s*(\d{1,2})\s*周")
CN_NUM = {"一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9, "十": 10,
          "十一": 11, "十二": 12, "十三": 13, "十四": 14, "十五": 15, "十六": 16}


# --------------------------------------------------------------------------- #
# 基础规则
# --------------------------------------------------------------------------- #
def day_of(text: str) -> int | None:
    raw = (text or "").strip()
    if not raw or len(raw) > 12:
        return None
    match = WEEKDAY_RE.search(raw)
    if match:
        return WEEKDAY_MAP.get(match.group(1))
    if len(raw) == 1 and raw in WEEKDAY_MAP:
        return WEEKDAY_MAP[raw]
    lower = raw.lower()
    for index, key in enumerate(("mon", "tue", "wed", "thu", "fri", "sat", "sun")):
        if lower == key:
            return index + 1
    return None


def section_span(text: str) -> tuple[int, int] | None:
    raw = (text or "").strip().replace(" ", "")
    if not raw or len(raw) > 20:
        return None
    match = SECTION_HEAD_RE.search(raw)
    if match:
        start = int(match.group(1))
        end = int(match.group(2)) if match.group(2) else start
        if 1 <= start <= 20 and 1 <= end <= 20:
            return (min(start, end), max(start, end))
    # 「第一二节」「第三四节」
    chinese = re.match(r"^第?([一二三四五六七八九十]+)节?$", raw)
    if chinese:
        nums = _chinese_numbers(chinese.group(1))
        if nums:
            return (min(nums[0], nums[-1]), max(nums[0], nums[-1]))
    nums = [int(x) for x in re.findall(r"\d{1,2}", raw) if 1 <= int(x) <= 20]
    if nums:
        return (min(nums[0], nums[-1]), max(nums[0], nums[-1]))
    return None


def _chinese_numbers(text: str) -> list[int]:
    out: list[int] = []
    i = 0
    while i < len(text):
        two = text[i:i + 2]
        if two in CN_NUM:
            out.append(CN_NUM[two])
            i += 2
            continue
        if text[i] in CN_NUM:
            out.append(CN_NUM[text[i]])
        i += 1
    return out


def parse_weeks(text: str) -> tuple[list[int], str]:
    raw = (text or "").strip()
    if not raw or "周" not in raw:
        return [], ""
    normalized = (raw.replace("，", ",").replace("－", "-").replace("—", "-")
                  .replace("～", "-").replace("~", "-").replace(" ", ""))
    only_odd = "单" in normalized and "双" not in normalized
    only_even = "双" in normalized and "单" not in normalized
    # 「3-10|双周」「1-8周(单)」：先把单/双标记摘掉，否则数字和周字被它们隔开，正则匹配不到
    normalized = re.sub(r"[|｜]?\s*(单|双)(?=周)", "", normalized)
    normalized = normalized.replace("(单)", "").replace("(双)", "")
    weeks: set[int] = set()
    for group in re.findall(r"(\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*)周", normalized):
        for part in group.split(","):
            if not part:
                continue
            if "-" in part:
                a, _, b = part.partition("-")
                try:
                    start, end = int(a), int(b)
                except ValueError:
                    continue
                if start > end:
                    start, end = end, start
                weeks.update(range(start, min(end, 30) + 1))
            else:
                try:
                    weeks.add(int(part))
                except ValueError:
                    continue
    if only_odd:
        weeks = {w for w in weeks if w % 2 == 1}
    if only_even:
        weeks = {w for w in weeks if w % 2 == 0}
    return sorted(w for w in weeks if 1 <= w <= 30), raw


def compress_weeks(weeks: list[int]) -> str:
    if not weeks:
        return ""
    values = sorted(set(weeks))
    parts: list[str] = []
    start = prev = values[0]
    for value in values[1:]:
        if value == prev + 1:
            prev = value
            continue
        parts.append(f"{start}-{prev}" if start != prev else str(start))
        start = prev = value
    parts.append(f"{start}-{prev}" if start != prev else str(start))
    return ",".join(parts) + "周"


def plausible_name(name: str) -> bool:
    raw = (name or "").strip()
    if len(raw) < 2:
        return False
    if day_of(raw) is not None:
        return False
    if SECTION_HEAD_RE.match(raw):
        return False
    if raw.rstrip("：: ") in LABELS:
        return False
    if any(raw.replace(" ", "").startswith(b) for b in TIME_BUCKETS):
        return False
    return True


def looks_like_location(text: str) -> bool:
    raw = (text or "").strip()
    if not raw or len(raw) > 24 or "周" in raw:
        return False
    return bool(LOCATION_RE.search(raw))


# --------------------------------------------------------------------------- #
# 竖表：表头是星期，行是节次
# --------------------------------------------------------------------------- #
def _vertical_courses(soup: BeautifulSoup) -> list[dict[str, Any]]:
    best = None
    best_days = 0
    for table in soup.find_all("table"):
        rows = table.find_all("tr")
        if len(rows) < 3:
            continue
        day_cols, header_index = _header_day_columns(rows)
        if len(day_cols) > best_days:
            best_days = len(day_cols)
            best = (table, day_cols, header_index)
    if best is None or best_days < 5:
        return []

    table, day_cols, header_index = best
    rows = [r for r in table.find_all("tr") if r.find_all(["td", "th"])]
    data_rows = rows[header_index + 1:]
    courses: list[dict[str, Any]] = []
    for index, row in enumerate(data_rows):
        cells = row.find_all(["td", "th"])
        if not cells:
            continue
        label = cells[0].get_text(" ", strip=True)
        span = _row_span(label, index, len(data_rows))
        for column, day in day_cols.items():
            if column >= len(cells):
                continue
            for course in _cell_courses(cells[column], day, span[0], span[1]):
                courses.append(course)
    return courses


def _header_day_columns(rows) -> tuple[dict[int, int], int]:
    for index, row in enumerate(rows[:3]):
        found: dict[int, int] = {}
        for column, cell in enumerate(row.find_all(["td", "th"])):
            day = day_of(cell.get_text(" ", strip=True))
            if day:
                found[column] = day
        if len(found) >= 5:
            return found, index
    return {}, -1


def _row_span(label: str, index: int, total: int) -> tuple[int, int]:
    span = section_span(label)
    if span:
        return span
    if total == 5:
        return [(1, 2), (3, 4), (5, 6), (7, 8), (9, 10)][min(index, 4)]
    if total == 6:
        return [(1, 2), (3, 4), (5, 6), (7, 8), (9, 10), (11, 12)][min(index, 5)]
    start = index * 2 + 1
    return (start, start + 1)


def _cell_courses(cell, day: int, sec_start: int, sec_end: int) -> list[dict[str, Any]]:
    blocks = cell.find_all("div", class_=re.compile("kbcontent"))
    if not blocks:
        blocks = [cell]
    courses: list[dict[str, Any]] = []
    for block in blocks:
        for br in block.find_all("br"):
            br.replace_with("\n")
        text = block.get_text("\n")
        for chunk in SECTION_SEP_RE.split(text):
            lines = [x.strip() for x in chunk.split("\n") if x and x.strip()]
            if not lines:
                continue
            name = lines[0]
            if not plausible_name(name):
                continue
            weeks: list[int] = []
            week_text = ""
            others: list[str] = []
            for line in lines[1:]:
                if not week_text:
                    parsed, raw = parse_weeks(line)
                    if parsed:
                        weeks, week_text = parsed, raw
                        continue
                others.append(line)
            location = ""
            rest = list(others)
            for i, item in enumerate(others):
                if looks_like_location(item):
                    location = item
                    rest = [x for j, x in enumerate(others) if j != i]
                    break
            teacher = ""
            for item in rest:
                if 2 <= len(item) <= 12 and not re.search(r"[：:]", item) and item != name:
                    teacher = item
                    break
            courses.append({
                "name": name,
                "teacher": teacher,
                "location": location,
                "day": day,
                "start": sec_start,
                "end": sec_end,
                "weeks": weeks,
                "weekText": week_text or compress_weeks(weeks),
            })
    return courses


# --------------------------------------------------------------------------- #
# 横表：行是星期，格子里以「N-M节 (周次)」开头
# --------------------------------------------------------------------------- #
def _row_day_courses(soup: BeautifulSoup) -> list[dict[str, Any]]:
    best_table = None
    best_days = 0
    best_column = 0
    for table in soup.find_all("table"):
        rows = [r for r in table.find_all("tr") if r.find_all(["td", "th"])]
        if len(rows) < 3:
            continue
        found = _day_column(rows)
        if found and found[1] > best_days:
            best_table, best_days, best_column = table, found[1], found[0]
    if best_table is None or best_days < 3:
        return []

    courses: list[dict[str, Any]] = []
    for row in best_table.find_all("tr"):
        cells = row.find_all(["td", "th"])
        if len(cells) <= best_column:
            continue
        day = day_of(cells[best_column].get_text(" ", strip=True))
        if not day:
            continue
        for cell in cells[best_column + 1:]:
            for br in cell.find_all("br"):
                br.replace_with("\n")
            text = cell.get_text("\n")
            courses.extend(_row_day_blocks(text, day))
    return courses


def _day_column(rows) -> tuple[int, int] | None:
    for column in range(2):
        days = set()
        for row in rows:
            cells = row.find_all(["td", "th"])
            if len(cells) <= column:
                continue
            day = day_of(cells[column].get_text(" ", strip=True))
            if day:
                days.add(day)
        if len(days) >= 3:
            return column, len(days)
    return None


def _row_day_blocks(text: str, day: int) -> list[dict[str, Any]]:
    lines = [x.strip() for x in text.split("\n") if x.strip()]
    if not lines:
        return []
    blocks: list[list[str]] = []
    current: list[str] | None = None
    for line in lines:
        if SECTION_HEAD_RE.match(line):
            current = [line]
            blocks.append(current)
        elif current is not None:
            current.append(line)
    if not blocks:
        blocks = [lines]

    out: list[dict[str, Any]] = []
    for block in blocks:
        head = block[0]
        span = section_span(head)
        if not span:
            continue
        body = [x for x in block[1:] if x]
        if not body:
            continue
        name = body[0]
        if not plausible_name(name):
            continue
        weeks, week_text = parse_weeks(head)
        if not weeks:
            for line in body[1:]:
                weeks, week_text = parse_weeks(line)
                if weeks:
                    break
        location = ""
        for line in body[1:]:
            if looks_like_location(line):
                location = line
                break
        out.append({
            "name": name,
            "teacher": "",
            "location": location,
            "day": day,
            "start": span[0],
            "end": span[1],
            "weeks": weeks,
            "weekText": week_text or compress_weeks(weeks),
        })
    return out


# --------------------------------------------------------------------------- #
# 合并 / 入口
# --------------------------------------------------------------------------- #
def merge_courses(courses: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """同一门课相邻节次合并；同名同位置的完全重复只留一条（周次取并集）。"""
    merged: dict[tuple, dict[str, Any]] = {}
    for course in courses:
        key = (course["name"], course["day"], course["start"], course["end"], course["location"], course["teacher"])
        if key in merged:
            weeks = sorted(set(merged[key]["weeks"]) | set(course["weeks"]))
            merged[key]["weeks"] = weeks
            merged[key]["weekText"] = compress_weeks(weeks)
        else:
            merged[key] = dict(course)

    # 相邻节次、同名同地点、同一天 → 合起来
    items = sorted(merged.values(), key=lambda c: (c["day"], c["start"], c["name"]))
    result: list[dict[str, Any]] = []
    for course in items:
        joined = False
        for kept in result:
            if (kept["name"] == course["name"] and kept["day"] == course["day"]
                    and kept["location"] == course["location"] and kept["teacher"] == course["teacher"]
                    and kept["end"] + 1 == course["start"] and kept["weeks"] == course["weeks"]):
                kept["end"] = course["end"]
                joined = True
                break
        if not joined:
            result.append(course)
    return result


def parse_page(html: str) -> dict[str, Any]:
    soup = BeautifulSoup(html, "lxml")
    vertical = _vertical_courses(soup)
    row_day = _row_day_courses(soup)
    courses = merge_courses(row_day if len(row_day) > len(vertical) else vertical)

    text = soup.get_text(" ", strip=True)
    term = parse_term(text)
    return {
        "courses": courses,
        "warnings": [] if courses else ["页面里没有读出课程，可能不是课表页，或排版规则需要补充"],
        "term": term,
        "currentWeek": _current_week(text),
        "student": _student_name(text),
        "counts": {"vertical": len(vertical), "rowDay": len(row_day)},
    }


def parse_term(text: str) -> dict[str, str]:
    normalized = re.sub(r"\s+", " ", text or "")
    match = TERM_RE.search(normalized)
    if not match:
        return {"label": "", "xn": "", "xq": ""}
    year, term = match.group(1), match.group(2)
    term = {"一": "1", "二": "2", "三": "3", "四": "4"}.get(term, term)
    return {"label": f"{year} 学年 第{term}学期", "xn": year, "xq": term}


def _current_week(text: str) -> int:
    match = re.search(r"(?:当前|本周|现在是?)\s*第?\s*(\d{1,2})\s*周", text or "")
    if match:
        return int(match.group(1))
    return 0


def _student_name(text: str) -> str:
    match = re.search(r"【([\u4e00-\u9fa5]{2,4})】", text or "")
    if match:
        return match.group(1)
    match = re.search(r"([\u4e00-\u9fa5]{2,4})同学", text or "")
    return match.group(1) if match else ""


def describe_warning(result: dict[str, Any]) -> str:
    if result["courses"]:
        return ""
    if result["counts"]["vertical"] == 0 and result["counts"]["rowDay"] == 0:
        return "页面里没有找到可识别的课表表格"
    return "找到了表格，但没认出课程，可能页面结构有变化"