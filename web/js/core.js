/*
 * 课表助手 · iOS 网页版 —— 纯逻辑层
 *
 * 这里只放不碰 DOM 的函数：日期/周次换算、周次文本解析、ICS 读写、课表排版。
 * 浏览器里挂到 window.KSCore，Node 里可以 require 出来跑 tests/core.test.js。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.KSCore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var DAY_LABEL = ['一', '二', '三', '四', '五', '六', '日'];
  var MAX_WEEK = 25;
  var MIN_SECTIONS = 8;
  var MAX_SECTIONS = 16;

  // ---------------------------------------------------------------- 基础工具

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  function clamp(n, lo, hi) {
    n = Number(n);
    if (!isFinite(n)) return lo;
    return Math.min(hi, Math.max(lo, Math.round(n)));
  }

  function uid() {
    return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  /** 'YYYY-MM-DD' → 本地零点 Date；非法返回 null。 */
  function parseDate(str) {
    if (!str) return null;
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(str).trim());
    if (!m) return null;
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0);
    return isNaN(d.getTime()) ? null : d;
  }

  function dateStr(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function startOfDay(d) {
    var x = new Date(d.getTime());
    x.setHours(0, 0, 0, 0);
    return x;
  }

  function addDays(d, n) {
    var x = new Date(d.getTime());
    x.setDate(x.getDate() + n);
    return x;
  }

  /** 所在周的周一（本地零点）。 */
  function mondayOf(d) {
    var x = startOfDay(d);
    var offset = (x.getDay() + 6) % 7; // 周一 = 0
    return addDays(x, -offset);
  }

  /** 第几周：开学周一所在周 = 第 1 周。 */
  function weekOf(termStart, date) {
    var a = mondayOf(termStart);
    var b = mondayOf(date);
    return Math.round((b.getTime() - a.getTime()) / 604800000) + 1;
  }

  /** 第 week 周、星期 day（1–7）的日期。 */
  function dateOf(termStart, week, day) {
    return addDays(mondayOf(termStart), (week - 1) * 7 + (day - 1));
  }

  // ---------------------------------------------------------------- 作息时间

  function sectionStart(settings, k) {
    return settings.firstStart + (k - 1) * (settings.lesson + settings.break);
  }

  function sectionEnd(settings, k) {
    return sectionStart(settings, k) + settings.lesson;
  }

  function minuteText(m) {
    var h = Math.floor(m / 60) % 24;
    return pad2(h) + ':' + pad2(m % 60);
  }

  /** 表格要画多少行：设置值、课表里最大节次取大者。 */
  function rowsFor(settings, courses) {
    var maxEnd = 0;
    (courses || []).forEach(function (c) {
      if (c && c.end > maxEnd) maxEnd = c.end;
    });
    return clamp(Math.max(settings.sections || 12, maxEnd), MIN_SECTIONS, MAX_SECTIONS);
  }

  // ---------------------------------------------------------------- 周次文本

  /**
   * 把「1-5,7-18周」「1-16周(单)」「1,3,5周」解析成周次数组。
   * 也兼容教务系统常见的「1-16周(单周)」「第1-8周」。
   */
  function parseWeeks(text) {
    var result = { weeks: [], odd: false, even: false };
    if (!text) return result;
    var t = String(text)
      .replace(/第/g, '')
      .replace(/周次\s*[:：]?/, '')
      .replace(/星期/g, '');

    var odd = /单周|\(单\)|（单）/.test(t);
    var even = /双周|\(双\)|（双）/.test(t);
    result.odd = odd;
    result.even = even;

    var weeks = [];
    var re = /(\d+)\s*[-–—~至]\s*(\d+)|(\d+)/g;
    var m;
    while ((m = re.exec(t)) !== null) {
      if (m[1] !== undefined) {
        var a = Number(m[1]);
        var b = Number(m[2]);
        if (a > b) {
          var tmp = a;
          a = b;
          b = tmp;
        }
        for (var i = a; i <= b && i <= MAX_WEEK; i++) weeks.push(i);
      } else if (m[3] !== undefined) {
        weeks.push(Number(m[3]));
      }
    }

    weeks = uniqSorted(weeks).filter(function (w) {
      return w >= 1 && w <= MAX_WEEK;
    });
    if (odd) weeks = weeks.filter(function (w) { return w % 2 === 1; });
    if (even) weeks = weeks.filter(function (w) { return w % 2 === 0; });

    result.weeks = weeks;
    return result;
  }

  function uniqSorted(list) {
    var seen = {};
    var out = [];
    list.forEach(function (n) {
      if (!seen[n]) {
        seen[n] = 1;
        out.push(n);
      }
    });
    return out.sort(function (a, b) { return a - b; });
  }

  /** 周次数组 → 「1-5,7-18周」；全单/全双时写成「1-15周(单)」。 */
  function generateWeekText(weeks) {
    var list = uniqSorted(weeks || []).filter(function (w) {
      return w >= 1 && w <= MAX_WEEK;
    });
    if (!list.length) return '';

    var allOdd = list.every(function (w) { return w % 2 === 1; });
    var allEven = list.every(function (w) { return w % 2 === 0; });

    if (list.length >= 2 && allOdd) {
      return list[0] + '-' + list[list.length - 1] + '周(单)';
    }
    if (list.length >= 2 && allEven && list[0] === 2) {
      return list[0] + '-' + list[list.length - 1] + '周(双)';
    }
    return compressRuns(list) + '周';
  }

  function compressRuns(list) {
    var parts = [];
    var i = 0;
    while (i < list.length) {
      var start = list[i];
      var end = start;
      while (i + 1 < list.length && list[i + 1] === end + 1) {
        i++;
        end = list[i];
      }
      parts.push(start === end ? String(start) : start + '-' + end);
      i++;
    }
    return parts.join(',');
  }

  // ---------------------------------------------------------------- 课表排版

  /** 当周要显示的课。周次为空的课视为每周都有。 */
  function coursesOf(courses, week) {
    return (courses || []).filter(function (c) {
      return !c.weeks || c.weeks.length === 0 || c.weeks.indexOf(week) >= 0;
    });
  }

  /**
   * 同一天有课重叠时并排：返回 [{course, col, total}]，
   * 每张卡片的宽度 = 1/total，横向位置 = col/total。
   */
  function layoutDay(courses) {
    var sorted = (courses || []).slice().sort(function (a, b) {
      return a.start - b.start || b.end - a.end;
    });
    var groups = [];
    var current = null;
    var currentEnd = -1;

    sorted.forEach(function (c) {
      if (!current || c.start > currentEnd) {
        current = [];
        currentEnd = c.end;
        groups.push(current);
      }
      current.push(c);
      if (c.end > currentEnd) currentEnd = c.end;
    });

    var out = [];
    groups.forEach(function (group) {
      var columns = [];
      var placed = group.map(function (c) {
        var col = -1;
        for (var i = 0; i < columns.length; i++) {
          // 节次是闭区间：上一门课到第 2 节结束，下一门从第 2 节开始就重叠了
          if (columns[i] < c.start) {
            col = i;
            columns[i] = c.end;
            break;
          }
        }
        if (col < 0) {
          col = columns.length;
          columns.push(c.end);
        }
        return { course: c, col: col };
      });
      placed.forEach(function (p) {
        out.push({ course: p.course, col: p.col, total: columns.length });
      });
    });
    return out;
  }

  // ---------------------------------------------------------------- 数据归一

  function defaultSettings() {
    return {
      lesson: 45,
      break: 10,
      firstStart: 480,
      sections: 12,
      hideWeekend: false,
      theme: 'auto'
    };
  }

  function defaultData() {
    return {
      version: 1,
      meta: { termLabel: '', termStart: '', studentName: '' },
      settings: defaultSettings(),
      courses: []
    };
  }

  function normalizeCourse(c) {
    if (!c || typeof c !== 'object') return null;
    var day = clamp(c.day || 1, 1, 7);
    var start = clamp(c.start || 1, 1, MAX_SECTIONS);
    var end = clamp(c.end || start, start, MAX_SECTIONS);
    var weeks = Array.isArray(c.weeks)
      ? uniqSorted(c.weeks.map(Number).filter(function (w) {
          return w >= 1 && w <= MAX_WEEK;
        }))
      : [];
    var name = String(c.name || '').trim();
    if (!name) return null;
    return {
      id: String(c.id || uid()),
      name: name,
      teacher: String(c.teacher || '').trim(),
      location: String(c.location || '').trim(),
      day: day,
      start: start,
      end: end,
      weeks: weeks,
      weekText: String(c.weekText || '').trim()
    };
  }

  /**
   * 统一成 {version, meta, settings, courses}。
   * 同时兼容安卓版 Schedule.toJson() 的扁平结构（termLabel / courses）。
   */
  function normalize(input) {
    var out = defaultData();
    if (!input || typeof input !== 'object') return out;

    var meta = input.meta || {};
    out.meta.termLabel = String(meta.termLabel || input.termLabel || '').trim();
    out.meta.termStart = String(meta.termStart || input.termStart || '').trim();
    out.meta.studentName = String(meta.studentName || input.studentName || '').trim();

    var settings = input.settings || {};
    out.settings.lesson = clamp(settings.lesson || 45, 10, 120);
    out.settings.break = clamp(settings.break === 0 ? 0 : settings.break || 10, 0, 40);
    out.settings.firstStart = clamp(
      settings.firstStart === 0 ? 0 : settings.firstStart || 480,
      0,
      1439
    );
    out.settings.sections = clamp(settings.sections || 12, MIN_SECTIONS, MAX_SECTIONS);
    out.settings.hideWeekend = !!settings.hideWeekend;
    out.settings.theme = ['auto', 'light', 'dark'].indexOf(settings.theme) >= 0
      ? settings.theme
      : 'auto';

    out.courses = (input.courses || []).map(normalizeCourse).filter(Boolean);
    return out;
  }

  /** 卡片颜色：同名课颜色稳定，用 0–360 的色相表示。 */
  function hueOf(name) {
    var text = String(name || '');
    var hash = 0;
    for (var i = 0; i < text.length; i++) {
      hash = (hash * 31 + text.charCodeAt(i)) % 1000003;
    }
    var hues = [210, 158, 262, 34, 340, 12, 190, 286, 96, 228];
    return hues[hash % hues.length];
  }

  // ---------------------------------------------------------------- ICS 输出

  function icsEscape(text) {
    return String(text || '')
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\r\n/g, '\\n')
      .replace(/\n/g, '\\n');
  }

  function icsUnescape(text) {
    var out = '';
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (ch === '\\') {
        var next = text.charAt(++i);
        if (next === 'n' || next === 'N') out += '\n';
        else out += next;
      } else {
        out += ch;
      }
    }
    return out;
  }

  /** RFC 5545：每行不超过 75 字节，中文按 UTF-8 字节折行。 */
  function icsFold(line) {
    if (typeof TextEncoder === 'undefined') return line;
    var encoder = new TextEncoder();
    if (encoder.encode(line).length <= 75) return line;

    var parts = [];
    var chunk = '';
    var size = 0;
    for (var i = 0; i < line.length; i++) {
      var ch = line.charAt(i);
      var chSize = encoder.encode(ch).length;
      if (size + chSize > 74 && chunk) {
        parts.push(chunk);
        chunk = '';
        size = 0;
      }
      chunk += ch;
      size += chSize;
    }
    if (chunk) parts.push(chunk);
    return parts.length > 1 ? parts[0] + '\r\n ' + parts.slice(1).join('\r\n ') : line;
  }

  function icsStamp(date) {
    return (
      date.getUTCFullYear() +
      pad2(date.getUTCMonth() + 1) +
      pad2(date.getUTCDate()) +
      'T' +
      pad2(date.getUTCHours()) +
      pad2(date.getUTCMinutes()) +
      pad2(date.getUTCSeconds()) +
      'Z'
    );
  }

  function icsDate(date, minuteOfDay) {
    return (
      date.getFullYear() +
      pad2(date.getMonth() + 1) +
      pad2(date.getDate()) +
      'T' +
      pad2(Math.floor(minuteOfDay / 60)) +
      pad2(minuteOfDay % 60) +
      '00'
    );
  }

  /**
   * 生成 .ics：和安卓版 IcsWriter 一样的口径——
   * 一门课一周一个 VEVENT（不压 RRULE），浮动时间，带提前 15 分钟提醒。
   * 额外写一个 X-KS-TERMSTART，方便再导回本网页时还原学期。
   */
  function buildIcs(options) {
    var courses = options.courses || [];
    var settings = options.settings || defaultSettings();
    var termStart = parseDate(options.termStart);
    var termLabel = options.termLabel || '课表';
    var now = options.now || new Date();
    var lines = [];

    lines.push('BEGIN:VCALENDAR');
    lines.push('VERSION:2.0');
    lines.push('PRODID:-//KeSchedule//课表助手 iOS//CN');
    lines.push('CALSCALE:GREGORIAN');
    lines.push('METHOD:PUBLISH');
    lines.push('X-WR-CALNAME:' + icsEscape(termLabel || '课表'));
    lines.push('X-WR-TIMEZONE:Asia/Shanghai');
    if (termStart) lines.push('X-KS-TERMSTART:' + dateStr(termStart));

    if (termStart) {
      var stamp = icsStamp(now);
      courses.forEach(function (course, index) {
        if (course.day < 1 || course.day > 7) return;
        var startMinute = sectionStart(settings, course.start);
        var endMinute = sectionEnd(settings, course.end);
        if (endMinute <= startMinute) return;

        var weeks = course.weeks && course.weeks.length
          ? course.weeks
          : Array.from({ length: 18 }, function (_, i) { return i + 1; });

        uniqSorted(weeks).forEach(function (week) {
          if (week < 1 || week > MAX_WEEK) return;
          var date = dateOf(termStart, week, course.day);
          var summary = course.name || '课程';
          var weekText = course.weekText || generateWeekText(course.weeks);

          var description = '';
          if (course.teacher) description += '教师：' + course.teacher;
          if (weekText) description += (description ? '\\n' : '') + '周次：' + weekText;
          description += (description ? '\\n' : '') + '节次：第' + course.start + '-' + course.end + '节';

          lines.push('BEGIN:VEVENT');
          lines.push('UID:c' + index + '-w' + week + '-d' + course.day + '-s' + course.start + '@keschedule.app');
          lines.push('DTSTAMP:' + stamp);
          lines.push('DTSTART:' + icsDate(date, startMinute));
          lines.push('DTEND:' + icsDate(date, endMinute));
          lines.push('SUMMARY:' + icsEscape(summary));
          if (course.location) lines.push('LOCATION:' + icsEscape(course.location));
          lines.push('DESCRIPTION:' + description);
          lines.push('BEGIN:VALARM');
          lines.push('TRIGGER:-PT15M');
          lines.push('ACTION:DISPLAY');
          lines.push('DESCRIPTION:' + icsEscape(summary));
          lines.push('END:VALARM');
          lines.push('END:VEVENT');
        });
      });
    }

    lines.push('END:VCALENDAR');
    return lines.map(icsFold).join('\r\n') + '\r\n';
  }

  // ---------------------------------------------------------------- ICS 解析

  function parseIcsDate(value) {
    if (!value) return null;
    var m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/.exec(String(value).trim());
    if (!m) return null;
    var y = Number(m[1]);
    var mo = Number(m[2]) - 1;
    var d = Number(m[3]);
    var h = Number(m[4]);
    var mi = Number(m[5]);
    var s = Number(m[6] || 0);
    if (m[7]) return new Date(Date.UTC(y, mo, d, h, mi, s));
    return new Date(y, mo, d, h, mi, s);
  }

  function inferSection(settings, minute) {
    for (var k = 1; k <= MAX_SECTIONS; k++) {
      if (minute >= sectionStart(settings, k) && minute < sectionEnd(settings, k)) return k;
    }
    return 1;
  }

  /**
   * 解析 .ics（安卓版导出的、系统日历导出的都行）。
   * 返回 { courses, termStart, termLabel }。
   */
  function parseIcs(text, options) {
    options = options || {};
    var settings = options.settings || defaultSettings();
    var rawLines = String(text || '')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .split('\n');

    var lines = [];
    rawLines.forEach(function (line) {
      if ((line.charAt(0) === ' ' || line.charAt(0) === '\t') && lines.length) {
        lines[lines.length - 1] += line.slice(1);
      } else {
        lines.push(line);
      }
    });

    var events = [];
    var current = null;
    var inAlarm = false;
    var termStart = '';
    var calName = '';

    lines.forEach(function (line) {
      if (!line) return;
      var idx = line.indexOf(':');
      if (idx < 0) return;
      var head = line.slice(0, idx);
      var value = line.slice(idx + 1);
      var key = head.split(';')[0].toUpperCase();

      if (key === 'BEGIN') {
        var what = value.trim().toUpperCase();
        if (what === 'VEVENT') current = {};
        else if (what === 'VALARM') inAlarm = true;
        return;
      }
      if (key === 'END') {
        var endWhat = value.trim().toUpperCase();
        if (endWhat === 'VEVENT') {
          if (current) events.push(current);
          current = null;
        } else if (endWhat === 'VALARM') {
          inAlarm = false;
        }
        return;
      }
      if (key === 'X-WR-CALNAME') {
        calName = icsUnescape(value).trim();
        return;
      }
      if (key === 'X-KS-TERMSTART') {
        termStart = icsUnescape(value).trim();
        return;
      }
      if (!current || inAlarm) return;

      if (key === 'SUMMARY') current.SUMMARY = icsUnescape(value);
      else if (key === 'LOCATION') current.LOCATION = icsUnescape(value);
      else if (key === 'DESCRIPTION' && !current.DESCRIPTION) current.DESCRIPTION = icsUnescape(value);
      else if (key === 'DTSTART') current.DTSTART = value;
      else if (key === 'DTEND') current.DTEND = value;
    });

    var groups = {};
    var earliest = null;

    events.forEach(function (ev) {
      var startAt = parseIcsDate(ev.DTSTART);
      if (!startAt) return;
      var endAt = parseIcsDate(ev.DTEND) || new Date(startAt.getTime() + 45 * 60000);
      var name = String(ev.SUMMARY || '').trim();
      if (!name) return;

      var teacher = '';
      var weeksText = '';
      var section = null;
      String(ev.DESCRIPTION || '').split('\n').forEach(function (row) {
        var t = row.trim();
        var m;
        if ((m = /^教师[:：]\s*(.*)$/.exec(t))) teacher = m[1].trim();
        else if ((m = /^周次[:：]\s*(.*)$/.exec(t))) weeksText = m[1].trim();
        else if ((m = /^节次[:：]\s*第\s*(\d+)\s*(?:[-–~至]\s*(\d+))?\s*节/.exec(t))) {
          section = [Number(m[1]), Number(m[2] || m[1])];
        }
      });

      var day = ((startAt.getDay() + 6) % 7) + 1;
      var startSection = section ? section[0] : 0;
      var endSection = section ? section[1] : 0;
      if (!startSection) {
        startSection = inferSection(settings, startAt.getHours() * 60 + startAt.getMinutes());
        endSection = inferSection(
          settings,
          Math.max(0, endAt.getHours() * 60 + endAt.getMinutes() - 1)
        );
        if (endSection < startSection) endSection = startSection;
      }

      var key = [name, teacher, ev.LOCATION || '', day, startSection, endSection].join('|');
      if (!groups[key]) {
        groups[key] = {
          name: name,
          teacher: teacher,
          location: String(ev.LOCATION || '').trim(),
          day: day,
          start: startSection,
          end: endSection,
          dates: [],
          weeksText: ''
        };
      }
      var group = groups[key];
      group.dates.push(startAt);
      if (weeksText && !group.weeksText) group.weeksText = weeksText;
      if (!earliest || startAt < earliest) earliest = startAt;
    });

    var baseMonday = termStart ? parseDate(termStart) : null;
    if (!baseMonday) baseMonday = earliest ? mondayOf(earliest) : null;

    var courses = Object.keys(groups).map(function (key) {
      var g = groups[key];
      var parsed = g.weeksText ? parseWeeks(g.weeksText) : { weeks: [] };
      var weeks = parsed.weeks;

      if (!weeks.length && baseMonday) {
        var set = {};
        g.dates.forEach(function (d) {
          var w = weekOf(baseMonday, d);
          if (w >= 1 && w <= MAX_WEEK) set[w] = 1;
        });
        weeks = Object.keys(set).map(Number).sort(function (a, b) { return a - b; });
      }

      return {
        id: uid(),
        name: g.name,
        teacher: g.teacher,
        location: g.location,
        day: g.day,
        start: g.start,
        end: g.end,
        weeks: weeks,
        weekText: g.weeksText || generateWeekText(weeks)
      };
    });

    courses.sort(function (a, b) {
      return a.day - b.day || a.start - b.start || a.name.localeCompare(b.name, 'zh');
    });

    return {
      courses: courses,
      termStart: termStart || (baseMonday ? dateStr(baseMonday) : ''),
      termLabel: calName && calName !== '课表' ? calName : ''
    };
  }

  return {
    DAY_LABEL: DAY_LABEL,
    MAX_WEEK: MAX_WEEK,
    pad2: pad2,
    clamp: clamp,
    uid: uid,
    parseDate: parseDate,
    dateStr: dateStr,
    addDays: addDays,
    mondayOf: mondayOf,
    weekOf: weekOf,
    dateOf: dateOf,
    sectionStart: sectionStart,
    sectionEnd: sectionEnd,
    minuteText: minuteText,
    rowsFor: rowsFor,
    parseWeeks: parseWeeks,
    generateWeekText: generateWeekText,
    coursesOf: coursesOf,
    layoutDay: layoutDay,
    defaultData: defaultData,
    defaultSettings: defaultSettings,
    normalize: normalize,
    hueOf: hueOf,
    icsEscape: icsEscape,
    icsFold: icsFold,
    buildIcs: buildIcs,
    parseIcs: parseIcs
  };
});
