/*
 * 课表助手 · 教务系统同步（1.2.0）
 *
 * 网页自己不能跨域登录教务系统，所以由后端代登录、代抓取。这里负责：
 *   1. 把「后端地址 / 学校网址 / 学号 / 密码」记在这台手机的 localStorage 里，下次打开自动填好；
 *   2. 每次进入网页（或从后台切回来）弹一张浮窗，点「刷新课表」才真正去抓，抓完自动收起。
 * 账号密码只在这台设备上，不会发给除你自己后端以外的地方。
 */
(function () {
  'use strict';

  var K = window.KSCore;
  var $ = function (id) { return document.getElementById(id); };
  var KEY = 'keschedule.sync.v2';
  var OLD_KEY = 'keschedule.sync.v1';
  var REPEAT_GAP = 30 * 1000;      // 刚同步过 30 秒内不重复弹窗
  var FLOAT_HIDE_DELAY = 2400;     // 成功后浮窗停留时间

  var cfg = loadCfg();
  var pending = { token: '', busy: false, from: '' };
  var floatDismissed = false;

  // ---------------------------------------------------------------- 存取配置

  function blank() {
    return {
      apiBase: '', url: '', username: '', password: '', system: '',
      lastSync: 0, lastSig: '', school: ''
    };
  }

  function merge(saved) {
    var base = blank();
    if (saved && typeof saved === 'object') {
      Object.keys(base).forEach(function (k) {
        if (saved[k] != null) base[k] = saved[k];
      });
    }
    return base;
  }

  function loadCfg() {
    try {
      var raw = localStorage.getItem(KEY);
      if (raw) return merge(JSON.parse(raw));
      var old = localStorage.getItem(OLD_KEY);
      if (old) {
        var migrated = merge(JSON.parse(old));
        localStorage.setItem(KEY, JSON.stringify(migrated));
        return migrated;
      }
    } catch (e) { /* 坏数据忽略 */ }
    return blank();
  }

  function saveCfg() {
    try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) { /* 忽略 */ }
  }

  function apiRoot() {
    return String(cfg.apiBase || '').replace(/\/+$/, '');
  }

  function ready() {
    return !!(apiRoot() && cfg.url && cfg.username && cfg.password);
  }

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function timeText(ts) {
    if (!ts) return '';
    var d = new Date(ts);
    var now = new Date();
    var sameDay = d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    var hm = pad(d.getHours()) + ':' + pad(d.getMinutes());
    return sameDay ? ('今天 ' + hm) : ((d.getMonth() + 1) + '-' + d.getDate() + ' ' + hm);
  }

  function schoolLabel() {
    if (cfg.school) return cfg.school;
    var raw = String(cfg.url || '');
    var m = raw.match(/^(?:https?:\/\/)?([^\/:?#]+)/i);
    return m ? m[1] : '教务系统';
  }

  function signature(courses) {
    return courses.map(function (c) {
      return [c.name, c.day, c.start, c.end, c.location, (c.weeks || []).join('.')].join('|');
    }).join(';');
  }

  // ---------------------------------------------------------------- 设置页文案

  function setStatus(text, kind) {
    var el = $('syncStatus');
    if (!el) return;
    el.textContent = text;
    el.dataset.kind = kind || '';
  }

  function render() {
    if (!$('syncApi')) return;
    $('syncApi').value = cfg.apiBase;
    $('syncUrl').value = cfg.url;
    $('syncUser').value = cfg.username;
    $('syncPass').value = cfg.password ? '••••••' : '';

    if (ready()) {
      setStatus(cfg.lastSync
        ? '上次同步：' + timeText(cfg.lastSync) + ' · 打开网页点浮窗即可刷新'
        : '账号已记住，回到课表点浮窗里的「刷新课表」');
    } else {
      setStatus('填好网址和账号后点「登录并抓课表」，以后打开网页就不用再填了');
    }
    floatRender();
  }

  // ---------------------------------------------------------------- 浮窗

  function floatRender() {
    var el = $('syncFloat');
    if (!el) return;
    var sub = $('syncFloatSub');
    if (sub) {
      var parts = [schoolLabel()];
      if (cfg.username) parts.push('学号 ' + cfg.username);
      parts.push(cfg.lastSync ? ('上次同步 ' + timeText(cfg.lastSync)) : '还没同步过');
      sub.textContent = parts.join(' · ');
    }
    if (!ready()) {
      var btn = $('syncFloatBtn');
      if (btn) btn.textContent = '去设置账号';
    }
  }

  function floatShow(kind) {
    var el = $('syncFloat');
    if (!el) return;
    if (isSettingsTab()) return;          // 设置页自己就有按钮，不叠浮窗
    floatDismissed = false;
    el.hidden = false;
    el.dataset.kind = kind || 'ready';
    floatRender();
    if (kind !== 'captcha') {
      var cap = $('syncFloatCaptchaRow');
      if (cap) cap.hidden = true;
    }
  }

  function floatHide() {
    var el = $('syncFloat');
    if (el) el.hidden = true;
  }

  function floatSay(text, kind) {
    var el = $('syncFloatSub');
    if (!el) return;
    el.textContent = text;
    el.dataset.kind = kind || '';
  }

  function isSettingsTab() {
    var s = $('viewSettings');
    return s ? !s.hidden : false;
  }

  function bindFloat() {
    var el = $('syncFloat');
    if (!el) return;

    $('syncFloatBtn').addEventListener('click', function () {
      if (pending.busy) return;
      if (!ready()) {
        window.KSApp.toast('先去设置里填学校网址和账号');
        if (window.KSApp.setTab) window.KSApp.setTab('settings');
        floatHide();
        return;
      }
      runSync('float');
    });

    $('syncFloatLater').addEventListener('click', function () {
      floatDismissed = true;
      floatHide();
    });

    $('syncFloatClose').addEventListener('click', function () {
      floatDismissed = true;
      floatHide();
    });

    var capInput = $('syncFloatCaptcha');
    if (capInput) {
      capInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (!pending.busy) runSync('float');
        }
      });
    }

    document.querySelectorAll('.tab').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (btn.dataset.tab === 'settings') floatHide();
        else if (ready() && !floatDismissed) floatShow('ready');
      });
    });
  }

  // ---------------------------------------------------------------- 设置页绑定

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
      runSync('settings');
    });

    $('syncForget').addEventListener('click', function () {
      cfg.username = '';
      cfg.password = '';
      cfg.lastSig = '';
      saveCfg();
      $('syncUser').value = '';
      $('syncPass').value = '';
      setStatus('已清除本机保存的账号密码（课表保留）');
      floatHide();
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

  function captchaValue() {
    var f = $('syncFloatCaptchaRow');
    var s = $('syncCaptchaRow');
    var el = (f && !f.hidden) ? $('syncFloatCaptcha') : ((s && !s.hidden) ? $('syncCaptcha') : null);
    return el ? (el.value || '').trim() : '';
  }

  function showCaptcha(res, from) {
    pending.token = res.captchaToken || '';
    var settingsRow = $('syncCaptchaRow');
    var settingsImg = $('syncCaptchaImg');
    var settingsInput = $('syncCaptcha');
    var floatRow = $('syncFloatCaptchaRow');
    var floatImg = $('syncFloatCaptchaImg');
    var floatInput = $('syncFloatCaptcha');

    if (settingsRow && settingsImg) {
      settingsImg.src = res.captchaImage;
      if (settingsInput) settingsInput.value = '';
      settingsRow.hidden = (from === 'float');      // 只用一块输入框，避免读到空值
    }
    if (floatRow && floatImg) {
      floatImg.src = res.captchaImage;
      if (floatInput) floatInput.value = '';
      floatRow.hidden = (from !== 'float');
      if (from === 'float') {
        floatShow('captcha');
        if (floatInput) floatInput.focus();
      }
    }
  }

  function hideCaptcha() {
    pending.token = '';
    var a = $('syncCaptchaRow');
    if (a) a.hidden = true;
    var b = $('syncFloatCaptchaRow');
    if (b) b.hidden = true;
    var c = $('syncCaptcha');
    if (c) c.value = '';
    var d = $('syncFloatCaptcha');
    if (d) d.value = '';
  }

  function runSync(from) {
    if (pending.busy) return Promise.resolve();
    pending.busy = true;
    pending.from = from;

    var btn = $('syncBtn');
    var fbtn = $('syncFloatBtn');
    if (btn) btn.disabled = true;
    if (fbtn) { fbtn.disabled = true; fbtn.textContent = '正在刷新…'; }
    if (from === 'float') floatSay('正在登录 ' + schoolLabel() + ' …');
    else setStatus('正在登录教务系统…');

    var body = {
      url: cfg.url,
      username: cfg.username,
      password: cfg.password,
      system: cfg.system || null
    };
    var code = captchaValue();
    if (pending.token && code) {
      body.captchaToken = pending.token;
      body.captchaCode = code;
    }

    return fetch(apiRoot() + '/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (res) {
      return res.json().catch(function () { throw new Error('后端返回的不是 JSON（地址对不对？）'); });
    }).then(function (res) {
      handleResult(res, from);
    }).catch(function (err) {
      var msg = '同步失败：' + (err && err.message ? err.message : '网络不通');
      setStatus(msg, 'error');
      if (from === 'float') floatSay('连不上后端，点「刷新课表」重试', 'error');
      if (from === 'settings') window.KSApp.toast('同步失败，检查后端地址');
    }).then(function () {
      pending.busy = false;
      if (btn) btn.disabled = false;
      if (fbtn) { fbtn.disabled = false; fbtn.textContent = '刷新课表'; }
    });
  }

  function handleResult(res, from) {
    if (res && res.needCaptcha) {
      showCaptcha(res, from);
      setStatus('教务系统要验证码，照着图片填一次就好', 'error');
      if (from === 'float') floatSay('要验证码：照图填一下，回车即可', 'error');
      return;
    }

    if (!res || !res.ok) {
      pending.token = '';
      var msg = (res && res.error) || '登录失败';
      var hint = res && res.errorCode === 'bad_password' ? '（账号或密码不对）' : '';
      setStatus(msg + hint, 'error');
      if (from === 'float') floatSay(msg + hint, 'error');
      else window.KSApp.toast(msg);
      return;
    }

    hideCaptcha();
    applySchedule(res, from);
  }

  function applySchedule(res, from) {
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
      if (from === 'float') floatSay('没抓到课程，过会儿再点一次', 'error');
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
    var head = '已更新 ' + courses.length + ' 门课 · ' + timeText(cfg.lastSync);
    setStatus('同步成功：' + courses.length + ' 门课 · ' + timeText(cfg.lastSync), 'ok');

    if (from === 'float') {
      floatSay(head + (changed ? '（有变化）' : ''), 'ok');
      setTimeout(function () {
        if (!pending.busy) floatHide();
      }, FLOAT_HIDE_DELAY);
      window.KSApp.toast('课表已刷新，共 ' + courses.length + ' 门课');
    } else {
      render();
      window.KSApp.toast('课表已更新，共 ' + courses.length + ' 门课');
    }
  }

  // ---------------------------------------------------------------- 启动

  function detectApi() {
    var host = location.hostname;
    var localOk = location.protocol === 'https:' || host === 'localhost' || host === '127.0.0.1' ||
      /^\d+\.\d+\.\d+\.\d+$/.test(host);
    if (!localOk) return Promise.resolve();
    // 网页由后端同域托管时，后端地址直接取当前域名，用户不用手填
    return fetch('/api/health', { method: 'GET' })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (json) {
        if (json && json.ok) {
          var changed = cfg.apiBase !== location.origin;
          cfg.apiBase = location.origin;
          if (changed) saveCfg();
          render();
        }
      })
      .catch(function () { /* 静态托管时没有后端，正常 */ });
  }

  function boot() {
    bind();
    bindFloat();
    detectApi().then(function () {
      render();
      if (!ready()) return;
      if (Date.now() - (cfg.lastSync || 0) < REPEAT_GAP) return;
      setTimeout(function () { floatShow('ready'); }, 700);
    });

    // 从后台切回前台：超过半分钟没同步就再提醒一次（不自动登录）
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) return;
      if (!ready() || floatDismissed) return;
      if (Date.now() - (cfg.lastSync || 0) < REPEAT_GAP) return;
      floatShow('again');
    });
  }

  window.KSAppSync = {
    boot: boot,
    render: render,
    syncNow: function () { readInputs(); return runSync('settings'); },
    showFloat: floatShow
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
