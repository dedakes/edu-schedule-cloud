/*
 * 课表助手 · 教务系统同步
 *
 * 网页自己不能跨域登录教务系统，所以由后端代登录、代抓取，这里只负责：
 * 记住学校网址与账号（只存这台设备）→ 调 /api/sync → 把课表写进本机数据。
 * 打开网页、切回前台时自动同步一次，课表有变动会提示。
 */
(function () {
  'use strict';

  var K = window.KSCore;
  var $ = function (id) { return document.getElementById(id); };
  var KEY = 'keschedule.sync.v1';
  var AUTO_INTERVAL = 10 * 60 * 1000;

  var cfg = loadCfg();
  var pending = { token: '', busy: false };

  function loadCfg() {
    var base = { apiBase: '', url: '', username: '', password: '', system: '', lastSync: 0, lastSig: '' };
    try {
      var raw = localStorage.getItem(KEY);
      if (raw) {
        var saved = JSON.parse(raw);
        Object.keys(base).forEach(function (k) {
          if (saved[k] != null) base[k] = saved[k];
        });
      }
    } catch (e) { /* 坏数据忽略 */ }
    return base;
  }

  function saveCfg() {
    try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) { /* 忽略 */ }
  }

  function apiRoot() {
    return String(cfg.apiBase || '').replace(/\/+$/, '');
  }

  function setStatus(text, kind) {
    var el = $('syncStatus');
    if (!el) return;
    el.textContent = text;
    el.dataset.kind = kind || '';
  }

  function timeText(ts) {
    if (!ts) return '';
    var d = new Date(ts);
    return (d.getMonth() + 1) + '-' + d.getDate() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function signature(courses) {
    return courses.map(function (c) {
      return [c.name, c.day, c.start, c.end, c.location, (c.weeks || []).join('.')].join('|');
    }).join(';');
  }

  // ---------------------------------------------------------------- 界面

  function render() {
    if (!$('syncApi')) return;
    $('syncApi').value = cfg.apiBase;
    $('syncUrl').value = cfg.url;
    $('syncUser').value = cfg.username;
    $('syncPass').value = cfg.password ? '••••••' : '';

    if (cfg.url && cfg.username && cfg.password) {
      setStatus(cfg.lastSync
        ? '上次同步：' + timeText(cfg.lastSync) + '（打开网页会自动同步）'
        : '已保存账号，点上面的按钮抓一次课表');
    } else {
      setStatus('填好网址和账号后点「登录并抓课表」，以后打开网页会自动同步');
    }
  }

  function bind() {
    if (!$('syncBtn')) return;

    $('syncApi').addEventListener('change', function () {
      cfg.apiBase = this.value.trim().replace(/\/+$/, '');
      saveCfg();
    });
    $('syncUrl').addEventListener('change', function () {
      cfg.url = this.value.trim();
      cfg.system = '';
      saveCfg();
    });
    $('syncUser').addEventListener('change', function () {
      cfg.username = this.value.trim();
      saveCfg();
    });
    $('syncPass').addEventListener('focus', function () {
      if (this.value.indexOf('•') === 0) this.value = '';
    });
    $('syncPass').addEventListener('input', function () {
      if (this.value.indexOf('•') === 0) return;
      cfg.password = this.value;
      saveCfg();
    });
    $('syncPass').addEventListener('blur', function () {
      if (!this.value) this.value = cfg.password ? '••••••' : '';
    });

    $('syncBtn').addEventListener('click', function () {
      readInputs();
      if (!apiRoot()) { setStatus('先填后端地址（部署后拿到的网址）', 'error'); return; }
      if (!cfg.url) { setStatus('先填学校教务系统网址', 'error'); return; }
      if (!cfg.username || !cfg.password) { setStatus('学号和密码都要填', 'error'); return; }
      sync(true);
    });

    $('syncForget').addEventListener('click', function () {
      cfg.username = '';
      cfg.password = '';
      cfg.lastSig = '';
      saveCfg();
      $('syncUser').value = '';
      $('syncPass').value = '';
      setStatus('已清除本机保存的账号密码（课表保留）');
    });
  }

  function readInputs() {
    cfg.apiBase = ($('syncApi').value || '').trim().replace(/\/+$/, '');
    cfg.url = ($('syncUrl').value || '').trim();
    cfg.username = ($('syncUser').value || '').trim();
    var pass = $('syncPass').value || '';
    if (pass && pass.indexOf('•') !== 0) cfg.password = pass;
    saveCfg();
  }

  // ---------------------------------------------------------------- 同步

  function sync(manual) {
    if (pending.busy) return Promise.resolve();
    pending.busy = true;
    var btn = $('syncBtn');
    if (btn) btn.disabled = true;
    if (manual) setStatus('正在登录教务系统…');

    var captchaInput = $('syncCaptcha');
    var body = {
      url: cfg.url,
      username: cfg.username,
      password: cfg.password,
      system: cfg.system || null
    };
    if (pending.token && captchaInput && captchaInput.value.trim()) {
      body.captchaToken = pending.token;
      body.captchaCode = captchaInput.value.trim();
    }

    return fetch(apiRoot() + '/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (res) {
      return res.json().catch(function () { throw new Error('后端返回的不是 JSON（地址对不对？）'); });
    }).then(function (res) {
      handleResult(res, manual);
    }).catch(function (err) {
      setStatus('同步失败：' + (err && err.message ? err.message : '网络不通'), 'error');
      if (manual) window.KSApp.toast('同步失败，检查后端地址');
    }).then(function () {
      pending.busy = false;
      if (btn) btn.disabled = false;
    });
  }

  function handleResult(res, manual) {
    if (res && res.needCaptcha) {
      pending.token = res.captchaToken || '';
      cfg.system = cfg.system || '';
      $('syncCaptchaRow').hidden = false;
      $('syncCaptchaImg').src = res.captchaImage;
      $('syncCaptcha').value = '';
      $('syncCaptcha').focus();
      setStatus('教务系统要验证码，照着图片填一次就好', 'error');
      return;
    }

    if (!res || !res.ok) {
      pending.token = '';
      var msg = (res && res.error) || '登录失败';
      var hint = res && res.errorCode === 'bad_password' ? '（账号或密码不对）' : '';
      setStatus(msg + hint, 'error');
      if (manual) window.KSApp.toast(msg);
      return;
    }

    pending.token = '';
    $('syncCaptchaRow').hidden = true;
    applySchedule(res, manual);
  }

  function applySchedule(res, manual) {
    var app = window.KSApp;
    var data = app.data();
    var before = signature(data.courses);
    var courses = (res.courses || []).map(function (c) {
      return {
        id: K.uid(),
        name: c.name,
        teacher: c.teacher || '',
        location: c.location || '',
        day: c.day,
        start: c.start,
        end: c.end,
        weeks: c.weeks || [],
        weekText: c.weekText || ''
      };
    });
    if (!courses.length) {
      setStatus('后端没拿到课程，稍后再试', 'error');
      return;
    }

    data.courses = courses;
    if (res.term && res.term.label) data.meta.termLabel = res.term.label;
    if (res.student && res.student.name) data.meta.studentName = res.student.name;
    if (res.currentWeek > 0) {
      var guess = K.dateStr(K.addDays(K.mondayOf(new Date()), -(res.currentWeek - 1) * 7));
      if (!data.meta.termStart || !K.parseDate(data.meta.termStart)) data.meta.termStart = guess;
    }
    app.save();
    app.refresh();

    var after = signature(courses);
    cfg.lastSync = Date.now();
    cfg.lastSig = after;
    saveCfg();

    var changed = before && after !== before;
    setStatus('同步成功：' + courses.length + ' 门课 · ' + timeText(cfg.lastSync), 'ok');
    if (manual) window.KSApp.toast('课表已更新，共 ' + courses.length + ' 门课');
    else if (changed) window.KSApp.toast('课表有更新，已自动刷新');
  }

  // ---------------------------------------------------------------- 启动

  function detectApi() {
    if (apiRoot()) return Promise.resolve();
    if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
      return Promise.resolve();
    }
    return fetch('/api/health', { method: 'GET' })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (json) {
        if (json && json.ok) {
          cfg.apiBase = location.origin;
          saveCfg();
          render();
        }
      })
      .catch(function () { /* 静态托管时没有后端，正常 */ });
  }

  function boot() {
    bind();
    detectApi().then(function () {
      render();
      if (!cfg.url || !cfg.username || !cfg.password || !apiRoot()) return;
      if (Date.now() - (cfg.lastSync || 0) < 60 * 1000) return;
      setTimeout(function () { sync(false); }, 900);
    });

    document.addEventListener('visibilitychange', function () {
      if (document.hidden) return;
      if (!cfg.url || !cfg.username || !cfg.password || !apiRoot()) return;
      if (Date.now() - (cfg.lastSync || 0) < AUTO_INTERVAL) return;
      sync(false);
    });
  }

  window.KSAppSync = { boot: boot, render: render, syncNow: function () { readInputs(); sync(true); } };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
