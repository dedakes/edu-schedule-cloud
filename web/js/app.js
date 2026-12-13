/*
 * 课表助手 · iOS 网页版 —— 界面层
 *
 * 只负责渲染和交互；周次、ICS、排版这些纯逻辑在 js/core.js。
 */
(function () {
  'use strict';

  var K = window.KSCore;
  var $ = function (id) { return document.getElementById(id); };

  var STORE_KEY = 'keschedule.ios.v1';
  var TIP_KEY = 'keschedule.ios.tip.v1';
  var ROW_H = 56;
  var TIME_W = 42;

  var data = load();
  var state = { tab: 'schedule', week: null };
  var today = new Date();

  // ---------------------------------------------------------------- 存储

  function load() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (raw) return K.normalize(JSON.parse(raw));
    } catch (e) { /* 坏数据就当空的 */ }
    return K.normalize(null);
  }

  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(data));
    } catch (e) {
      toast('保存失败：浏览器存储空间不足，先导出备份');
    }
  }

  // ---------------------------------------------------------------- 派生值

  function termStartDate() {
    return K.parseDate(data.meta.termStart);
  }

  function maxWeek() {
    var max = 18;
    data.courses.forEach(function (c) {
      c.weeks.forEach(function (w) { if (w > max) max = w; });
    });
    return K.clamp(Math.max(max, 18), 18, K.MAX_WEEK);
  }

  function currentWeek() {
    var term = termStartDate();
    if (!term) return 1;
    return K.clamp(K.weekOf(term, new Date()), 1, maxWeek());
  }

  function rows() {
    return K.rowsFor(data.settings, data.courses);
  }

  function isCurrentWeek(week) {
    return week === currentWeek() && !!termStartDate();
  }

  function todayDay() {
    return ((new Date().getDay() + 6) % 7) + 1;
  }

  // ---------------------------------------------------------------- 小工具

  function esc(text) {
    return String(text == null ? '' : text).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.hidden = false;
    el.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () {
      el.classList.remove('show');
      setTimeout(function () { el.hidden = true; }, 220);
    }, 2200);
  }

  // ---------------------------------------------------------------- 主题 / 页签

  function applyTheme() {
    var mode = data.settings.theme || 'auto';
    var dark = mode === 'dark' ||
      (mode === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  }

  function setTab(tab) {
    state.tab = tab;
    document.querySelectorAll('.tab').forEach(function (btn) {
      btn.classList.toggle('on', btn.dataset.tab === tab);
    });
    $('viewSchedule').hidden = tab !== 'schedule';
    $('viewSettings').hidden = tab !== 'settings';
    $('weekStrip').hidden = tab !== 'schedule' || data.courses.length === 0;
    $('fab').hidden = tab !== 'schedule';
    if (tab === 'settings') renderSettings();
    else renderBoard();
  }

  // ---------------------------------------------------------------- 渲染

  function renderAll() {
    applyTheme();
    var max = maxWeek();
    if (!state.week) state.week = currentWeek();
    state.week = K.clamp(state.week, 1, max);

    renderHeader();
    renderWeekStrip();
    renderBoard();

    var isEmpty = data.courses.length === 0;
    $('empty').hidden = !isEmpty;
    $('board').hidden = isEmpty;
    $('weekStrip').hidden = state.tab !== 'schedule' || isEmpty;
  }

  function renderHeader() {
    var week = state.week;
    var current = currentWeek();
    var badge = isCurrentWeek(week) ? '<i class="badge">本周</i>' : '';
    $('weekTitle').innerHTML = '第 ' + week + ' 周' + badge;

    var term = termStartDate();
    if (!term) {
      $('weekRange').textContent = '未设开学日期';
      return;
    }
    var mon = K.dateOf(term, week, 1);
    var sun = K.dateOf(term, week, 7);
    $('weekRange').textContent =
      (mon.getMonth() + 1) + '/' + mon.getDate() + ' - ' +
      (sun.getMonth() + 1) + '/' + sun.getDate();
    $('weekPill').classList.toggle('off-term', week !== current);
  }

  function renderWeekStrip() {
    var strip = $('weekStrip');
    var total = Math.max(maxWeek(), 20);
    var current = currentWeek();
    var html = '';
    for (var w = 1; w <= total; w++) {
      html += '<button type="button" class="week-chip' +
        (w === state.week ? ' on' : '') +
        (w === current ? ' is-current' : '') +
        '" data-week="' + w + '">' + w + '</button>';
    }
    strip.innerHTML = html;

    var active = strip.querySelector('.week-chip.on');
    if (active) {
      strip.scrollLeft = active.offsetLeft - strip.clientWidth / 2 + active.clientWidth / 2;
    }
  }

  function renderBoard() {
    if (state.tab !== 'schedule' || data.courses.length === 0) return;

    var board = $('board');
    var days = data.settings.hideWeekend ? 5 : 7;
    var rowCount = rows();
    var avail = board.clientWidth || window.innerWidth;
    var dayW = Math.max(46, Math.floor((avail - TIME_W) / days));

    $('boardInner').innerHTML = buildBoardHtml(days, dayW, rowCount);

    // 竖向滚动条出现后会占掉十几像素，宽度要再收一次，避免右侧多出一条横向滚动条
    if (board.scrollWidth > board.clientWidth + 1) {
      var shrink = Math.ceil((board.scrollWidth - board.clientWidth) / days);
      if (dayW - shrink >= 46) {
        dayW -= shrink;
        $('boardInner').innerHTML = buildBoardHtml(days, dayW, rowCount);
      }
    }
  }

  function buildBoardHtml(days, dayW, rowCount) {
    var settings = data.settings;
    var week = state.week;
    var term = termStartDate();
    var current = isCurrentWeek(week);
    var tDay = todayDay();
    var list = K.coursesOf(data.courses, week);
    var totalW = TIME_W + dayW * days;
    var html = '';

    html += '<div class="head-row" style="width:' + totalW + 'px">';
    html += '<div class="corner" style="width:' + TIME_W + 'px">节</div>';
    for (var d = 1; d <= days; d++) {
      var date = term ? K.dateOf(term, week, d) : null;
      html += '<div class="head-day' + (current && d === tDay ? ' today' : '') + '" style="width:' + dayW + 'px">' +
        '<b>周' + K.DAY_LABEL[d - 1] + '</b>' +
        '<span>' + (date ? (date.getMonth() + 1) + '/' + date.getDate() : '') + '</span>' +
        '</div>';
    }
    html += '</div>';

    html += '<div class="body-row" style="width:' + totalW + 'px">';
    html += '<div class="time-col" style="width:' + TIME_W + 'px">';
    for (var k = 1; k <= rowCount; k++) {
      html += '<div class="time-cell" style="height:' + ROW_H + 'px">' +
        '<b>' + k + '</b><span>' + K.minuteText(K.sectionStart(settings, k)) + '</span></div>';
    }
    html += '</div>';

    for (var day = 1; day <= days; day++) {
      var dayCourses = list.filter(function (c) { return c.day === day; });
      var laid = K.layoutDay(dayCourses);
      html += '<div class="day-col' + (current && day === tDay ? ' today' : '') +
        '" data-day="' + day + '" style="width:' + dayW + 'px;height:' + (rowCount * ROW_H) + 'px">';

      laid.forEach(function (item) {
        var c = item.course;
        var top = (c.start - 1) * ROW_H + 2;
        var height = (c.end - c.start + 1) * ROW_H - 4;
        var width = (dayW - 4) / item.total;
        var left = item.col * width + 2;
        var showLoc = height >= ROW_H * 2 - 8 && c.location;
        html += '<button type="button" class="course" data-id="' + esc(c.id) + '" style="' +
          'top:' + top + 'px;height:' + height + 'px;left:' + left + 'px;width:' + (width - 2) + 'px;' +
          '--h:' + K.hueOf(c.name) + '">' +
          '<span class="c-name">' + esc(c.name) + '</span>' +
          (showLoc ? '<span class="c-loc">' + esc(c.location) + '</span>' : '') +
          '</button>';
      });

      if (current && day === tDay) {
        var lineTop = nowLineTop(rowCount);
        if (lineTop !== null) html += '<div class="now-line" style="top:' + lineTop + 'px"></div>';
      }
      html += '</div>';
    }
    html += '</div>';

    return html;
  }

  function nowLineTop(rowCount) {
    var settings = data.settings;
    var now = new Date();
    var minute = now.getHours() * 60 + now.getMinutes();
    var first = K.sectionStart(settings, 1);
    var last = K.sectionStart(settings, rowCount + 1);
    if (minute < first || minute > last) return null;
    var ratio = (minute - first) / (settings.lesson + settings.break);
    return Math.round(Math.min(ratio, rowCount) * ROW_H);
  }

  // ---------------------------------------------------------------- 周次操作

  function setWeek(week) {
    state.week = K.clamp(week, 1, maxWeek());
    renderHeader();
    renderWeekStrip();
    renderBoard();
  }

  // ---------------------------------------------------------------- 弹层

  function openSheet(html) {
    var sheet = $('sheet');
    sheet.innerHTML = html;
    sheet.scrollTop = 0;
    document.documentElement.classList.add('sheet-open');
    $('backdrop').hidden = false;
    sheet.hidden = false;
    requestAnimationFrame(function () {
      $('backdrop').classList.add('show');
      sheet.classList.add('show');
    });
  }

  function closeSheet() {
    var sheet = $('sheet');
    $('backdrop').classList.remove('show');
    sheet.classList.remove('show');
    setTimeout(function () {
      if (!sheet.classList.contains('show')) {
        sheet.hidden = true;
        $('backdrop').hidden = true;
        sheet.innerHTML = '';
        document.documentElement.classList.remove('sheet-open');
      }
    }, 260);
  }

  function openDetail(id) {
    var c = data.courses.filter(function (x) { return x.id === id; })[0];
    if (!c) return;
    var s = data.settings;
    var timeText = '周' + K.DAY_LABEL[c.day - 1] + ' 第 ' + c.start + '-' + c.end + ' 节';
    var clock = K.minuteText(K.sectionStart(s, c.start)) + ' - ' + K.minuteText(K.sectionEnd(s, c.end));
    var weeksText = c.weekText || K.generateWeekText(c.weeks) || '每周';

    openSheet(
      '<div class="sheet-head">' +
        '<span class="sheet-kicker">课程详情</span>' +
        '<h3>' + esc(c.name) + '</h3>' +
      '</div>' +
      '<dl class="kv">' +
        '<div><dt>时间</dt><dd>' + timeText + '<br><small>' + clock + '</small></dd></div>' +
        '<div><dt>周次</dt><dd>' + esc(weeksText) + '</dd></div>' +
        (c.teacher ? '<div><dt>教师</dt><dd>' + esc(c.teacher) + '</dd></div>' : '') +
        (c.location ? '<div><dt>地点</dt><dd>' + esc(c.location) + '</dd></div>' : '') +
      '</dl>' +
      '<div class="sheet-actions">' +
        '<button type="button" class="btn" id="editCourse">编辑</button>' +
        '<button type="button" class="btn danger" id="deleteCourse">删除</button>' +
      '</div>'
    );

    $('editCourse').addEventListener('click', function () {
      closeSheet();
      setTimeout(function () { openEditor(c); }, 120);
    });
    $('deleteCourse').addEventListener('click', function () {
      if (!window.confirm('删除「' + (c.name || '课程') + '」？')) return;
      data.courses = data.courses.filter(function (x) { return x.id !== c.id; });
      save();
      closeSheet();
      renderAll();
      toast('已删除');
    });
  }

  function openEditor(course) {
    var isNew = !course;
    var c = course || {
      id: '',
      name: '',
      teacher: '',
      location: '',
      day: todayDay(),
      start: 1,
      end: 2,
      weeks: []
    };

    var rowCount = Math.max(rows(), 12);
    var weekTotal = Math.max(maxWeek(), 20);
    var picked = {};
    (c.weeks || []).forEach(function (w) { picked[w] = 1; });

    var dayButtons = '';
    for (var d = 1; d <= 7; d++) {
      dayButtons += '<button type="button" data-day="' + d + '" class="' + (d === c.day ? 'on' : '') + '">周' + K.DAY_LABEL[d - 1] + '</button>';
    }

    var startOptions = '';
    var endOptions = '';
    for (var k = 1; k <= rowCount; k++) {
      startOptions += '<option value="' + k + '"' + (k === c.start ? ' selected' : '') + '>' + k + '</option>';
      endOptions += '<option value="' + k + '"' + (k === c.end ? ' selected' : '') + '>' + k + '</option>';
    }

    var weekChips = '';
    for (var w = 1; w <= weekTotal; w++) {
      weekChips += '<button type="button" data-week="' + w + '" class="' + (picked[w] ? 'on' : '') + '">' + w + '</button>';
    }

    openSheet(
      '<div class="sheet-head">' +
        '<span class="sheet-kicker">' + (isNew ? '新增课程' : '编辑课程') + '</span>' +
        '<h3>' + (isNew ? '新课程' : esc(c.name)) + '</h3>' +
      '</div>' +
      '<div class="form">' +
        '<label class="field"><span>课程名称</span>' +
          '<input id="fName" type="text" value="' + esc(c.name) + '" placeholder="如 高等数学" autocomplete="off" enterkeyhint="done"></label>' +
        '<div class="field-row">' +
          '<label class="field"><span>教师</span><input id="fTeacher" type="text" value="' + esc(c.teacher) + '" placeholder="可不填" autocomplete="off"></label>' +
          '<label class="field"><span>地点</span><input id="fLocation" type="text" value="' + esc(c.location) + '" placeholder="可不填" autocomplete="off"></label>' +
        '</div>' +
        '<div class="field"><span>星期</span><div class="seg" id="fDays">' + dayButtons + '</div></div>' +
        '<div class="field-row">' +
          '<label class="field"><span>开始节</span><select id="fStart">' + startOptions + '</select></label>' +
          '<label class="field"><span>结束节</span><select id="fEnd">' + endOptions + '</select></label>' +
        '</div>' +
        '<div class="field"><span>上课周次</span>' +
          '<div class="week-actions">' +
            '<button type="button" data-act="all">全选</button>' +
            '<button type="button" data-act="odd">单周</button>' +
            '<button type="button" data-act="even">双周</button>' +
            '<button type="button" data-act="none">清空</button>' +
          '</div>' +
          '<div class="week-grid" id="fWeeks">' + weekChips + '</div>' +
          '<p class="hint" id="weeksHint"></p>' +
        '</div>' +
      '</div>' +
      '<div class="sheet-actions">' +
        '<button type="button" class="btn ghost" id="cancelEdit">取消</button>' +
        '<button type="button" class="btn primary" id="saveCourse">保存</button>' +
      '</div>'
    );

    var editorDay = c.day;

    function updateHint() {
      var list = Object.keys(picked).map(Number).sort(function (a, b) { return a - b; });
      $('weeksHint').textContent = list.length
        ? '记为 ' + K.generateWeekText(list)
        : '不选 = 每周都上';
    }
    updateHint();

    $('fDays').addEventListener('click', function (e) {
      var btn = e.target.closest('button');
      if (!btn) return;
      editorDay = Number(btn.dataset.day);
      Array.prototype.forEach.call(this.children, function (b) {
        b.classList.toggle('on', Number(b.dataset.day) === editorDay);
      });
    });

    $('fStart').addEventListener('change', function () {
      var start = Number(this.value);
      var endSelect = $('fEnd');
      if (Number(endSelect.value) < start) endSelect.value = String(start);
    });

    $('fWeeks').addEventListener('click', function (e) {
      var btn = e.target.closest('button');
      if (!btn) return;
      var w = Number(btn.dataset.week);
      if (picked[w]) {
        delete picked[w];
        btn.classList.remove('on');
      } else {
        picked[w] = 1;
        btn.classList.add('on');
      }
      updateHint();
    });

    document.querySelectorAll('.week-actions button').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var act = btn.dataset.act;
        var chips = $('fWeeks').children;
        for (var i = 0; i < chips.length; i++) {
          var w = Number(chips[i].dataset.week);
          var on = act === 'all' || (act === 'odd' && w % 2 === 1) || (act === 'even' && w % 2 === 0);
          if (on) picked[w] = 1;
          else delete picked[w];
          chips[i].classList.toggle('on', on);
        }
        updateHint();
      });
    });

    $('cancelEdit').addEventListener('click', closeSheet);
    $('saveCourse').addEventListener('click', function () {
      var name = $('fName').value.trim();
      if (!name) {
        toast('先填课程名称');
        $('fName').focus();
        return;
      }
      var start = Number($('fStart').value);
      var end = Math.max(start, Number($('fEnd').value));
      var weeks = Object.keys(picked).map(Number).sort(function (a, b) { return a - b; });

      var saved = {
        id: c.id || K.uid(),
        name: name,
        teacher: $('fTeacher').value.trim(),
        location: $('fLocation').value.trim(),
        day: editorDay,
        start: start,
        end: end,
        weeks: weeks,
        weekText: weeks.length ? K.generateWeekText(weeks) : ''
      };

      if (isNew) data.courses.push(saved);
      else {
        data.courses = data.courses.map(function (x) { return x.id === saved.id ? saved : x; });
      }
      save();
      closeSheet();
      renderAll();
      toast(isNew ? '已添加' : '已保存');
    });

    setTimeout(function () { $('fName').focus(); }, 320);
  }

  // ---------------------------------------------------------------- 设置页

  function renderSettings() {
    var s = data.settings;
    $('setTermLabel').value = data.meta.termLabel || '';
    $('setTermStart').value = data.meta.termStart || '';
    $('setFirstStart').value = K.minuteText(s.firstStart);
    $('setLesson').value = s.lesson;
    $('setBreak').value = s.break;
    $('setSections').value = s.sections;
    $('setHideWeekend').checked = !!s.hideWeekend;
    $('setTheme').value = s.theme;

    var term = termStartDate();
    $('termHint').textContent = term
      ? '现在是第 ' + currentWeek() + ' 周（按周一算，' + data.meta.termStart + '）。'
      : '填了开学日期，才能显示「当前第几周」、导出带日期的日历。';

    var rowCount = rows();
    var parts = [];
    [1, 2].forEach(function (k) {
      parts.push('第' + k + '节 ' + K.minuteText(K.sectionStart(s, k)) + '-' + K.minuteText(K.sectionEnd(s, k)));
    });
    if (rowCount > 2) parts.push('…');
    if (rowCount > 2) {
      parts.push('第' + rowCount + '节 ' + K.minuteText(K.sectionStart(s, rowCount)) + '-' + K.minuteText(K.sectionEnd(s, rowCount)));
    }
    $('timetablePreview').textContent = parts.join(' · ');

    if (window.KSAppSync) window.KSAppSync.render();
  }

  function bindSettings() {
    $('setTermLabel').addEventListener('change', function () {
      data.meta.termLabel = this.value.trim();
      save();
    });

    $('setTermStart').addEventListener('change', function () {
      var picked = K.parseDate(this.value);
      if (!picked) {
        data.meta.termStart = '';
      } else {
        var monday = K.mondayOf(picked);
        data.meta.termStart = K.dateStr(monday);
        this.value = data.meta.termStart;
        toast('已按 ' + data.meta.termStart + '（周一）算第 1 周');
      }
      state.week = null;
      save();
      renderSettings();
      renderAll();
    });

    $('setFirstStart').addEventListener('change', function () {
      var m = /^(\d{1,2}):(\d{2})$/.exec(this.value);
      if (!m) {
        this.value = K.minuteText(data.settings.firstStart);
        return;
      }
      data.settings.firstStart = K.clamp(Number(m[1]) * 60 + Number(m[2]), 0, 1439);
      this.value = K.minuteText(data.settings.firstStart);
      afterTimetableChange();
    });

    $('setLesson').addEventListener('change', function () {
      data.settings.lesson = K.clamp(this.value, 10, 120);
      this.value = data.settings.lesson;
      afterTimetableChange();
    });

    $('setBreak').addEventListener('change', function () {
      data.settings.break = K.clamp(this.value, 0, 40);
      this.value = data.settings.break;
      afterTimetableChange();
    });

    $('setSections').addEventListener('change', function () {
      data.settings.sections = K.clamp(this.value, 8, 16);
      this.value = data.settings.sections;
      afterTimetableChange();
    });

    $('setHideWeekend').addEventListener('change', function () {
      data.settings.hideWeekend = this.checked;
      save();
      renderBoard();
    });

    $('setTheme').addEventListener('change', function () {
      data.settings.theme = this.value;
      save();
      applyTheme();
    });
  }

  function afterTimetableChange() {
    save();
    renderSettings();
    renderBoard();
  }

  // ---------------------------------------------------------------- 导入导出

  function readText(file, done) {
    var reader = new FileReader();
    reader.onload = function () {
      // Windows 记事本存的文件可能带 BOM，会毒到 JSON.parse 和 ICS 第一行
      done(String(reader.result || '').replace(/^\uFEFF/, ''));
    };
    reader.onerror = function () { toast('读文件失败'); };
    reader.readAsText(file, 'utf-8');
  }

  function download(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(url);
      a.remove();
    }, 1500);
  }

  function saveFile(name, text, mime) {
    var blob = new Blob([text], { type: mime + ';charset=utf-8' });
    var file = null;
    try { file = new File([blob], name, { type: mime }); } catch (e) { /* 老系统没有 File */ }

    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: name }).catch(function (err) {
        if (err && err.name === 'AbortError') return; // 用户自己取消，不再另存一份
        download(blob, name);
        toast('已生成 ' + name);
      });
      return;
    }
    download(blob, name);
    toast('已生成 ' + name);
  }

  function importIcsFile(file) {
    readText(file, function (text) {
      var result;
      try {
        result = K.parseIcs(text, { settings: data.settings });
      } catch (e) {
        toast('导入失败：这个 .ics 读不懂');
        return;
      }
      if (!result.courses.length) {
        toast('没读到课程，确认是课表助手导出的 .ics');
        return;
      }
      if (!window.confirm('读到 ' + result.courses.length + ' 门课程，将替换当前课表。继续？')) return;

      data.courses = result.courses;
      if (result.termStart) data.meta.termStart = result.termStart;
      if (result.termLabel) data.meta.termLabel = result.termLabel;
      state.week = null;
      save();
      renderAll();
      if (state.tab === 'settings') renderSettings();
      toast('已导入 ' + result.courses.length + ' 门课程');
    });
  }

  function importJsonFile(file) {
    readText(file, function (text) {
      var obj;
      try {
        obj = JSON.parse(text);
      } catch (e) {
        toast('导入失败：不是合法的 JSON');
        return;
      }
      var next = K.normalize(obj);
      if (!next.courses.length) {
        toast('这个文件里没有课程');
        return;
      }
      if (!window.confirm('读到 ' + next.courses.length + ' 门课程，将替换当前数据。继续？')) return;

      data = next;
      state.week = null;
      save();
      renderAll();
      if (state.tab === 'settings') renderSettings();
      toast('已恢复 ' + data.courses.length + ' 门课程');
    });
  }

  function exportIcs() {
    if (!data.courses.length) {
      toast('还没有课表');
      return;
    }
    if (!termStartDate()) {
      toast('先在设置里填「开学第一周的周一」');
      setTab('settings');
      return;
    }
    var text = K.buildIcs({
      courses: data.courses,
      settings: data.settings,
      termStart: data.meta.termStart,
      termLabel: data.meta.termLabel
    });
    saveFile('课表-' + data.meta.termStart + '.ics', text, 'text/calendar');
  }

  function exportJson() {
    var payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      meta: data.meta,
      settings: data.settings,
      courses: data.courses
    };
    saveFile(
      '课表备份-' + K.dateStr(new Date()) + '.json',
      JSON.stringify(payload, null, 2),
      'application/json'
    );
  }

  function clearAll() {
    if (!window.confirm('清空这台设备上的课表和设置？建议先导出 JSON 备份。')) return;
    data = K.normalize(null);
    state.week = null;
    save();
    renderAll();
    renderSettings();
    toast('已清空');
  }

  function bindDataActions() {
    $('btnImportIcs').addEventListener('click', function () { $('fileIcs').click(); });
    $('btnImportJson').addEventListener('click', function () { $('fileJson').click(); });
    $('btnExportIcs').addEventListener('click', exportIcs);
    $('btnExportJson').addEventListener('click', exportJson);
    $('btnClear').addEventListener('click', clearAll);

    $('emptyImport').addEventListener('click', function () { $('fileIcs').click(); });
    $('emptyAdd').addEventListener('click', function () { openEditor(null); });
    $('emptyDemo').addEventListener('click', loadDemo);

    $('fileIcs').addEventListener('change', function () {
      var file = this.files && this.files[0];
      if (file) importIcsFile(file);
      this.value = '';
    });
    $('fileJson').addEventListener('change', function () {
      var file = this.files && this.files[0];
      if (file) importJsonFile(file);
      this.value = '';
    });
  }

  // ---------------------------------------------------------------- 示例课表

  function loadDemo() {
    var termStart = K.dateStr(K.addDays(K.mondayOf(new Date()), -8 * 7));
    var courses = [
      ['高等数学 A', '张伟', '教1-101', 1, 1, 2, '1-16周'],
      ['大学英语', '李娜', '外语楼203', 1, 3, 4, '1-16周'],
      ['数据结构', '王强', '计算机楼301', 2, 1, 2, '1-18周'],
      ['操作系统', '陈敏', '计算机楼305', 2, 3, 4, '1-18周'],
      ['大学物理', '刘洋', '教2-201', 3, 1, 2, '1-16周'],
      ['体育（篮球）', '赵磊', '体育馆', 3, 5, 6, '1-16周'],
      ['马克思主义基本原理', '孙丽', '教3-102', 4, 3, 4, '1-16周'],
      ['数据结构实验', '王强', '机房 A206', 5, 5, 6, '3-18周'],
      ['大学生心理健康', '周静', '教4-108', 5, 7, 8, '1-8周'],
      ['程序设计竞赛训练', '郑凯', '创新实验室', 6, 1, 3, '2-18周']
    ].map(function (row) {
      var parsed = K.parseWeeks(row[6]);
      return {
        id: K.uid(),
        name: row[0],
        teacher: row[1],
        location: row[2],
        day: row[3],
        start: row[4],
        end: row[5],
        weeks: parsed.weeks,
        weekText: row[6]
      };
    });

    data.courses = courses;
    data.meta.termStart = termStart;
    data.meta.termLabel = '示例学期';
    state.week = null;
    save();
    renderAll();
    toast('示例课表已载入，设置里可以清空');
  }

  // ---------------------------------------------------------------- 事件绑定

  function bindChrome() {
    $('weekPill').addEventListener('click', function () {
      if (!termStartDate()) {
        toast('先填一下开学日期');
        setTab('settings');
        return;
      }
      setWeek(currentWeek());
      toast('已回到第 ' + currentWeek() + ' 周');
    });

    $('todayBtn').addEventListener('click', function () {
      if (!termStartDate()) {
        toast('先填一下开学日期');
        setTab('settings');
        return;
      }
      setWeek(currentWeek());
    });

    $('weekStrip').addEventListener('click', function (e) {
      var chip = e.target.closest('.week-chip');
      if (chip) setWeek(Number(chip.dataset.week));
    });

    $('boardInner').addEventListener('click', function (e) {
      var card = e.target.closest('.course');
      if (card) openDetail(card.dataset.id);
    });

    $('fab').addEventListener('click', function () { openEditor(null); });

    $('backdrop').addEventListener('click', closeSheet);

    document.querySelectorAll('.tab').forEach(function (btn) {
      btn.addEventListener('click', function () { setTab(btn.dataset.tab); });
    });

    var touchX = 0;
    var touchY = 0;
    $('board').addEventListener('touchstart', function (e) {
      if (e.touches.length !== 1) return;
      touchX = e.touches[0].clientX;
      touchY = e.touches[0].clientY;
    }, { passive: true });

    $('board').addEventListener('touchend', function (e) {
      var t = e.changedTouches[0];
      var dx = t.clientX - touchX;
      var dy = t.clientY - touchY;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.6) {
        setWeek(state.week + (dx < 0 ? 1 : -1));
      }
    }, { passive: true });

    var resizeTimer = null;
    window.addEventListener('resize', function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(renderBoard, 120);
    });

    if (window.matchMedia) {
      var mq = window.matchMedia('(prefers-color-scheme: dark)');
      var onChange = function () {
        if (data.settings.theme === 'auto') applyTheme();
      };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }
  }

  function maybeShowInstallTip() {
    var ua = navigator.userAgent || '';
    var isIOS = /iPad|iPhone|iPod/.test(ua) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    var standalone = window.navigator.standalone === true ||
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
    if (!isIOS || standalone) return;
    if (localStorage.getItem(TIP_KEY)) return;

    $('installTip').hidden = false;
    $('installTipClose').addEventListener('click', function () {
      $('installTip').hidden = true;
      try { localStorage.setItem(TIP_KEY, '1'); } catch (e) { /* 忽略 */ }
    });
  }

  function tick() {
    var now = new Date();
    if (K.dateStr(now) !== K.dateStr(today)) {
      today = now;
      renderAll();
    } else if (state.tab === 'schedule') {
      renderBoard();
    }
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    var local = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    if (location.protocol !== 'https:' && !local) return;
    navigator.serviceWorker.register('sw.js').catch(function () { /* 离线能力可选 */ });
  }

  // ---------------------------------------------------------------- 启动

  // 给 sync.js 用的少量入口（不暴露内部状态，只给读写数据与重绘的方法）
  window.KSApp = {
    data: function () { return data; },
    save: save,
    refresh: function () { state.week = currentWeek(); renderAll(); },
    toast: toast,
    setTab: setTab
  };

  function init() {
    bindChrome();
    bindSettings();
    bindDataActions();
    applyTheme();

    state.week = currentWeek();
    setTab('schedule');
    renderAll();
    maybeShowInstallTip();
    registerServiceWorker();

    setInterval(tick, 60000);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) tick();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
