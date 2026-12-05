(function () {
'use strict';
var KEY = 'apex-bridge-demo-v1';
// Сервер push (push/server.mjs на VPS). Пусто = push выключен.
var PUSH_API = 'https://push.hor1zon.tech';
var C = DEMO.contacts;
var S; // состояние (копия демо-данных + действия пользователя), хранится в localStorage

function fresh() {
  return { user: null, mode: 'sales', tab: 'today', done: {}, promises: clone(DEMO.promises), sms: clone(DEMO.sms), hist: {}, seq: 1, calls: seedCalls(), cf: 'all' };
}
function clone(x) { return JSON.parse(JSON.stringify(x)); }
function seedCalls() {
  var now = Date.now();
  return DEMO.calls.map(function (x, i) { var y = clone(x); y.id = 'k' + i; y.ts = now - x.ago * 60000; delete y.ago; return y; });
}
function load() {
  try { S = JSON.parse(localStorage.getItem(KEY)) || fresh(); } catch (e) { S = fresh(); }
  if (!S.calls) { S.calls = seedCalls(); S.cf = 'all'; } // миграция со старой версии демо
}
function save() { localStorage.setItem(KEY, JSON.stringify(S)); }
function lastOf(k) { return (S.last && S.last[k]) || C[k].last; }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function $(sel) { return document.querySelector(sel); }
function nowHM() { var d = new Date(); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
function pad(n) { return (n < 10 ? '0' : '') + n; }
function plural(n, a, b, c) { var m = n % 10, h = n % 100; return n + ' ' + (m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 12 || h > 14) ? b : c); }

var ICON = {
  phone: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1A17 17 0 0 1 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1z"/></svg>',
  today: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  call: '<svg viewBox="0 0 24 24"><path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1A17 17 0 0 1 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1z"/></svg>',
  deals: '<svg viewBox="0 0 24 24"><path d="M9 11l3 3 8-8"/><path d="M20 12v6a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3h9"/></svg>',
  sms: '<svg viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg>',
  log: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
};

// ---------- запуск ----------
function boot() {
  load();
  var standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  var isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!standalone && isIOS && !sessionStorage.getItem('skipInstall')) {
    $('#install').hidden = false;
    $('#open-anyway').onclick = function () { sessionStorage.setItem('skipInstall', '1'); $('#install').hidden = true; start(); };
  } else start();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
}

function start() {
  if (!S.user) return renderLogin();
  render();
  if (!openFromHash()) schedulePush(1500);
}

// Переход из системного уведомления: ./#ev=e1 или ./#c=lakeview
function openFromHash() {
  var m = location.hash.match(/^#(ev|c)=([\w-]+)/);
  if (!m || !S.user) return false;
  history.replaceState(null, '', location.pathname);
  if (navigator.clearAppBadge) navigator.clearAppBadge().catch(function () {});
  var e = m[1] === 'ev' && DEMO.events.filter(function (x) { return x.id === m[2]; })[0];
  if (e) {
    if (S.mode !== e.mode) { S.mode = e.mode; save(); render(); }
    if (e.type === 'sms') threadSheet(e.c); else contactSheet(e.c, e);
  } else if (C[m[2]]) contactSheet(m[2]);
  return true;
}
window.addEventListener('hashchange', openFromHash);
if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', function (ev) {
  if (ev.data && ev.data.open) { location.hash = new URL(ev.data.open).hash; openFromHash(); }
});
document.addEventListener('visibilitychange', function () { if (!document.hidden && navigator.clearAppBadge) navigator.clearAppBadge().catch(function () {}); });

// ---------- настоящие push-уведомления ----------
function pushState() {
  if (!PUSH_API || PUSH_API.indexOf('http') !== 0) return 'nosrv';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    var standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
    return /iPhone|iPad/.test(navigator.userAgent) && !standalone ? 'install' : 'unsupported';
  }
  if (Notification.permission === 'denied') return 'denied';
  return S.pushSub && Notification.permission === 'granted' ? 'on' : 'off';
}
function api(path, body) {
  return fetch(PUSH_API + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined)
    .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || r.status); return j; }); });
}
function b64uToU8(s) { s = s.replace(/-/g, '+').replace(/_/g, '/'); var b = atob(s + '==='.slice((s.length + 3) % 4)); return Uint8Array.from(b, function (c) { return c.charCodeAt(0); }); }

function enablePush() {
  // Разрешение спрашиваем только по нажатию: иначе iOS откажет
  Notification.requestPermission().then(function (p) {
    if (p !== 'granted') throw new Error('Уведомления не разрешены');
    return Promise.all([navigator.serviceWorker.ready, api('/vapid')]);
  }).then(function (r) {
    return r[0].pushManager.getSubscription().then(function (old) {
      return old || r[0].pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToU8(r[1].key) });
    });
  }).then(function (sub) {
    S.pushSub = sub.toJSON(); save();
    return scheduleDay();
  }).then(function (n) {
    rerenderOpen(); toast('Уведомления включены · напоминаний на сегодня: ' + n);
  }).catch(function (e) { toast('Не получилось: ' + e.message); rerenderOpen(); });
}
function disablePush() {
  var sub = S.pushSub; S.pushSub = null; save(); rerenderOpen();
  if (sub) api('/cancel', { sub: sub }).catch(function () {});
  navigator.serviceWorker.ready.then(function (r) { return r.pushManager.getSubscription(); }).then(function (s) { if (s) s.unsubscribe(); });
  toast('Уведомления выключены');
}
// Напоминания по делам дня: сервер пришлет их в нужную минуту, даже если приложение закрыто
function scheduleDay() {
  if (!S.pushSub) return Promise.resolve(0);
  var now = new Date(), items = DEMO.events.filter(function (e) { return !S.done[e.id]; }).map(function (e) {
    var t = e.time.split(':'), d = new Date(now); d.setHours(+t[0], +t[1], 0, 0);
    var c = C[e.c];
    return { delay: Math.round((d - now) / 1000), title: 'Apex · ' + (e.type === 'meet' ? 'встреча' : e.type === 'sms' ? 'новое SMS' : 'пора звонить'),
      body: c.company + ' · ' + e.k + '. ' + e.s, url: './#ev=' + e.id, tag: e.id };
  }).filter(function (x) { return x.delay > 30; });
  return api('/schedule', { sub: S.pushSub, items: items, replace: true }).then(function (r) { return r.scheduled; });
}
function pushLater(sec, title, body, url, tag) {
  if (!S.pushSub) return Promise.reject(new Error('уведомления не включены'));
  return api('/schedule', { sub: S.pushSub, items: [{ delay: sec, title: title, body: body, url: url, tag: tag }] });
}
function testPush() {
  var c = C.lakeview;
  pushLater(60, 'Apex · пора звонить', c.company + ' · обещал перезвонить. Прошлый раз: ' + lastOf('lakeview'), './#ev=e1', 'test')
    .then(function () { toast('Придет через 1-2 минуты. Можно закрыть приложение и заблокировать телефон'); })
    .catch(function (e) { toast('Ошибка: ' + e.message); });
}
function pushCard() {
  var st = pushState();
  if (st === 'nosrv' || st === 'unsupported') return '';
  var t = {
    install: ['Уведомления', 'На iPhone системные уведомления работают только у приложения на экране «Домой». Установи его и открой с иконки.', ''],
    denied: ['Уведомления запрещены', 'Включи их в Настройках → Уведомления → Apex.', ''],
    off: ['Системные уведомления', 'Напоминания придут на заблокированный экран в нужную минуту, даже когда приложение закрыто.', '<button class="btn wide" data-act="push-on">Включить уведомления</button>'],
    on: ['Уведомления включены', 'Напоминания по делам дня запланированы на сервере.', '<div class="row"><button class="btn ghost" style="flex:1" data-act="push-test">Тест через 1 мин</button><button class="btn ghost" style="flex:1" data-act="push-off">Выключить</button></div>'],
  }[st];
  return '<div class="card"><div class="ttl">' + t[0] + '</div><div class="sub" style="margin:2px 0 ' + (t[2] ? '10px' : '0') + '">' + t[1] + '</div>' + t[2] + '</div>';
}
function rerenderOpen() { if ($('#sheet') && $('#sheet').dataset.kind === 'profile') profileSheet(); else render(); }

// ---------- вход ----------
function renderLogin() {
  $('#root').innerHTML =
    '<div class="screen dark"><img src="icons/icon-192.png" alt=""><h1>Apex · Мост</h1>' +
    '<p>Вход только для сотрудников Apex</p>' +
    '<button class="gbtn" data-act="login"><svg viewBox="0 0 48 48"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.9 6.1C12.4 13.7 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C.9 16.6 0 20.2 0 24s.9 7.4 2.6 10.7l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.2-13.5-9.9l-7.9 6.1C6.6 42.6 14.6 48 24 48z"/></svg>Войти через Google</button>' +
    '<p class="small">Только адреса @apexlocallabs.com · демо-режим, вход имитируется</p></div>';
}

// ---------- основной экран ----------
var TABS = [['today', 'Сегодня', ICON.today], ['call', 'Позвонить', ICON.call], ['log', 'Звонки', ICON.log], ['deals', 'Дела', ICON.deals], ['sms', 'SMS', ICON.sms]];

function render() {
  var d = new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
  var missed = S.calls.filter(function (x) { return x.dir === 'missed' && !x.seen; }).length;
  var unread = Object.keys(S.sms).reduce(function (n, k) { return n + (S.sms[k].unread || 0); }, 0);
  $('#root').innerHTML =
    '<header class="top"><div class="top-row"><div><small>' + esc(d.charAt(0).toUpperCase() + d.slice(1)) + '</small>' +
    '<h2>' + (S.mode === 'sales' ? 'Продажи' : 'Клиенты') + '<span class="demo">ДЕМО</span></h2></div>' +
    '<button class="ava" data-act="profile">' + esc(S.user.name.charAt(0)) + '</button></div>' +
    '<div class="seg"><button data-act="mode" data-v="sales" class="' + (S.mode === 'sales' ? 'on' : '') + '">Продажи</button>' +
    '<button data-act="mode" data-v="account" class="' + (S.mode === 'account' ? 'on' : '') + '">Клиенты</button></div></header>' +
    '<main>' + ({ today: viewToday, call: viewCall, log: viewLog, deals: viewDeals, sms: viewSms })[S.tab]() + '</main>' +
    '<nav>' + TABS.map(function (t) {
      return '<button data-act="tab" data-v="' + t[0] + '" class="' + (S.tab === t[0] ? 'on' : '') + '">' + t[2] + t[1] +
        (t[0] === 'sms' && unread ? '<span class="badge">' + unread + '</span>' : '') + (t[0] === 'log' && missed ? '<span class="badge">' + missed + '</span>' : '') + '</button>';
    }).join('') + '</nav>';
}

function evs() { return DEMO.events.filter(function (e) { return e.mode === S.mode; }); }

function viewToday() {
  var list = evs();
  var calls = list.filter(function (e) { return e.type !== 'meet' && e.type !== 'sms'; }).length;
  var meets = list.filter(function (e) { return e.type === 'meet'; }).length;
  var done = list.filter(function (e) { return S.done[e.id]; }).length;
  var items = list.map(function (e) { return { t: e.time, html: evHtml(e) }; });
  if (S.mode === 'sales') {
    DEMO.busy.forEach(function (b) { items.push({ t: b.from, html: '<div class="slot"><div class="tm">' + b.from + '</div><div class="busy">' + esc(b.label) + ' · до ' + b.to + '<br>Напоминаний и звонков не будет</div></div>' }); });
    DEMO.conflicts.forEach(function (x) {
      items.push({ t: x.time, html: '<div class="slot"><div class="tm">' + x.time + '</div><button class="ev t-risk" data-act="contact" data-c="' + x.c + '"><div class="k">Конфликт с календарем</div><div class="n">' + esc(C[x.c].company) + '</div><div class="warn">' + esc(x.text) + '</div></button></div>' });
    });
  }
  var n = nowHM();
  items.push({ t: n, html: '<div class="nowline">' + n + '</div>', now: 1 });
  items.sort(function (a, b) { return a.t < b.t ? -1 : a.t > b.t ? 1 : (a.now ? -1 : 1); });
  return (pushState() === 'on' ? '' : pushCard()) + '<div class="prog"><span><b>' + plural(calls, 'дело', 'дела', 'дел') + '</b></span><span><b>' + plural(meets, 'встреча', 'встречи', 'встреч') + '</b></span><span><b>' + done + '</b> сделано</span></div>' +
    '<div class="tl">' + items.map(function (i) { return i.html; }).join('') + '</div>';
}

function evHtml(e) {
  var c = C[e.c];
  return '<div class="slot"><div class="tm">' + e.time + '</div><button class="ev t-' + e.type + (S.done[e.id] ? ' done' : '') + '" data-act="event" data-id="' + e.id + '">' +
    '<div class="k">' + (S.done[e.id] ? 'Сделано · ' : '') + esc(e.k) + '</div><div class="n">' + esc(c.company) + ' · ' + plural(c.points, 'точка', 'точки', 'точек') + '</div><div class="s">' + esc(e.s) + '</div></button></div>';
}

function viewCall() {
  var groups = S.mode === 'sales' ? [
    ['1 · Обещанные звонки на сегодня', evs().filter(function (e) { return e.type === 'promised'; }).map(function (e) { return [e.c, e.k + ' · ' + e.time, e.id]; })],
    ['2 · Новые заявки', evs().filter(function (e) { return e.type === 'lead'; }).map(function (e) { return [e.c, e.s, e.id]; })],
    ['3 · Клиенты с сигналом', [['harbor', 'Пропустила 2 звонка · просит перенести', 'e4']]],
  ] : [
    ['1 · Обещано на сегодня', [['nova', 'Согласовать ответ на отзыв 2★', 'a1'], ['brightside', 'Ежемесячный звонок · 11:00', 'a2']]],
    ['2 · Риск оттока', [['metro', 'Не открыл 2 отчета, пропустил звонок', 'a3']]],
    ['3 · Вопросы клиентов', [['summit', '«Почему просела точка в Evanston?»', 'a4']]],
  ];
  return groups.map(function (g) {
    return '<h3>' + g[0] + '</h3>' + (g[1].length ? g[1].map(function (r) {
      var c = C[r[0]], done = S.done[r[2]];
      return '<div class="card"><div class="row"><div class="grow" data-act="contact" data-c="' + r[0] + '"><div class="ttl">' + esc(c.company) + '</div>' +
        '<div class="sub">' + esc(c.person) + ', ' + esc(c.role) + '</div><div class="sub">' + esc(r[1]) + '</div></div>' +
        (done ? '<span class="tag green">Сделано</span>' : '<button class="btn" data-act="call" data-c="' + r[0] + '" data-id="' + r[2] + '">' + ICON.phone + 'Позвонить</button>') + '</div></div>';
    }).join('') : '<div class="empty">Пусто</div>');
  }).join('');
}

// ---------- журнал звонков и набор номера ----------
function who(x) { return x.c ? C[x.c] : { company: x.phone, person: 'Номер не в CRM', role: '', phone: x.phone, points: 0 }; }
function dur(s) { return s ? Math.floor(s / 60) + ':' + pad(s % 60) : '0:00'; }
function dayLabel(ts) {
  var d = new Date(ts), t = new Date(); t.setHours(0, 0, 0, 0);
  var diff = Math.round((t - new Date(d).setHours(0, 0, 0, 0)) / 864e5);
  return diff === 0 ? 'Сегодня' : diff === 1 ? 'Вчера' : d.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
}
function hm(ts) { var d = new Date(ts); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
var DIR = {
  in: ['Входящий', '<svg viewBox="0 0 24 24" class="dir in"><path d="M17 7 7 17M7 9v8h8"/></svg>'],
  out: ['Исходящий', '<svg viewBox="0 0 24 24" class="dir out"><path d="M7 17 17 7M9 7h8v8"/></svg>'],
  missed: ['Пропущенный', '<svg viewBox="0 0 24 24" class="dir missed"><path d="M17 7 7 17M7 9v8h8"/></svg>'],
};
function findContact(ph) {
  var d = String(ph).replace(/\D/g, '').slice(-10);
  return Object.keys(C).filter(function (k) { return C[k].phone.replace(/\D/g, '').slice(-10) === d; })[0] || null;
}
function viewLog() {
  var f = S.cf || 'all';
  var list = S.calls.slice().sort(function (a, b) { return b.ts - a.ts; }).filter(function (x) { return f === 'all' || x.dir === f; });
  var chips = [['all', 'Все'], ['in', 'Входящие'], ['out', 'Исходящие'], ['missed', 'Пропущенные']].map(function (c) {
    return '<button data-act="cf" data-v="' + c[0] + '" class="' + (f === c[0] ? 'on' : '') + '">' + c[1] + '</button>';
  }).join('');
  var html = '<div class="card dial"><input id="dialnum" type="tel" inputmode="tel" autocomplete="tel" placeholder="Набрать номер"><button class="btn" data-act="dial">' + ICON.phone + 'Позвонить</button></div>' +
    '<div class="chips" style="margin:4px 0 10px">' + chips + '</div>', day = '';
  list.forEach(function (x) {
    var l = dayLabel(x.ts); if (l !== day) { day = l; html += '<h3>' + esc(l) + '</h3>'; }
    var w = who(x), st = x.dir === 'missed' ? '<span class="tag red">пропущен</span>' : x.noanswer ? '<span class="tag">не ответил</span>' :
      x.personal ? '<span class="tag orange">с телефона</span>' : x.rec ? '<span class="tag green">запись</span>' : '<span class="tag">нет записи</span>';
    html += '<div class="card row' + (x.dir === 'missed' && !x.seen ? ' unseen' : '') + '"><span class="dirw">' + DIR[x.dir][1] + '</span>' +
      '<div class="grow" data-act="callinfo" data-id="' + x.id + '"><div class="ttl' + (x.dir === 'missed' ? ' red' : '') + '">' + esc(w.company) + '</div>' +
      '<div class="sub">' + esc(w.person) + ' · ' + hm(x.ts) + (x.dur ? ' · ' + dur(x.dur) : '') + ' ' + st + '</div></div>' +
      '<button class="iconbtn" data-act="call" data-c="' + (x.c || '') + '" data-ph="' + esc(w.phone) + '" aria-label="Перезвонить">' + ICON.phone + '</button></div>';
  });
  return html + (list.length ? '' : '<div class="empty">Нет звонков</div>');
}
function callInfoSheet(id) {
  var x = S.calls.filter(function (y) { return y.id === id; })[0]; if (!x) return;
  if (x.dir === 'missed' && !x.seen) { x.seen = true; save(); render(); }
  var w = who(x);
  sheet('<div class="row"><span class="dirw">' + DIR[x.dir][1] + '</span><div class="grow"><h2>' + esc(w.company) + '</h2>' +
    '<div class="sub">' + esc(w.person) + (w.role ? ', ' + esc(w.role) : '') + ' · ' + esc(w.phone) + '</div></div></div>' +
    '<div class="card" style="margin-top:12px"><dl class="kv"><dt>Звонок</dt><dd>' + DIR[x.dir][0] + (x.noanswer ? ', не ответил' : '') + '</dd>' +
    '<dt>Когда</dt><dd>' + esc(dayLabel(x.ts)) + ', ' + hm(x.ts) + '</dd>' + (x.dur ? '<dt>Длительность</dt><dd>' + (x.personal ? '≈ ' : '') + dur(x.dur) + '</dd>' : '') +
    '<dt>Линия</dt><dd>' + (x.personal ? 'с этого телефона (tel:)' : 'рабочий номер Apex · GHL') + '</dd></dl></div>' +
    (x.sum ? '<div class="card"><div class="ai">' + (x.personal ? 'Заметка' : '✦ Итог') + '</div><div style="margin-top:4px">' + esc(x.sum) + '</div></div>' :
      '<div class="card"><span class="tag">нет записи</span> <span class="sub">' + (x.dir === 'missed' ? 'Звонок пропущен' : x.personal ? 'Звонки с телефона не записываются' : 'Разговора не было') + '</span></div>') +
    '<div class="row" style="margin-top:12px"><button class="btn" style="flex:1" data-act="call" data-c="' + (x.c || '') + '" data-ph="' + esc(w.phone) + '">' + ICON.phone + 'Перезвонить</button>' +
    (x.c ? '<button class="btn ghost" style="flex:1" data-act="contact" data-c="' + x.c + '">Карточка</button>' : '') + '</div>');
}
function logCall(k, dir, sec, extra) {
  var x = { id: 'k' + (S.seq++), c: k || null, dir: dir, ts: Date.now() - sec * 1000, dur: Math.round(sec), rec: false, sum: null };
  for (var p in extra) x[p] = extra[p];
  S.calls.push(x); save(); return x.id;
}

function myPromises() {
  return S.promises.filter(function (p) { return C[p.c].mode === S.mode || S.mode === 'sales' && p.c === 'summit'; });
}
function viewDeals() {
  var list = myPromises();
  var open = list.filter(function (p) { return !p.done; }), done = list.filter(function (p) { return p.done; });
  function row(p) {
    var tag = p.owner === 'Джастин' ? 'orange' : p.owner === 'Система' ? 'blue' : '';
    return '<div class="card"><div class="row"><button class="chk' + (p.done ? ' on' : '') + '" data-act="toggle" data-id="' + p.id + '" aria-label="Готово"></button>' +
      '<div class="grow" data-act="contact" data-c="' + p.c + '"><div class="ttl">' + esc(p.text) + '</div>' +
      '<div class="sub">' + esc(C[p.c].company) + ' · ' + esc(C[p.c].person) + ' · ' + esc(p.due) + '</div></div>' +
      '<span class="tag ' + tag + '">' + esc(p.owner) + '</span></div></div>';
  }
  return '<h3>Открытые · ' + open.length + '</h3>' + (open.map(row).join('') || '<div class="empty">Все выполнено</div>') +
    (done.length ? '<h3>Сделано</h3>' + done.map(row).join('') : '');
}

function viewSms() {
  var keys = Object.keys(S.sms).sort(function (a, b) { return (S.sms[b].unread || 0) - (S.sms[a].unread || 0); });
  return '<h3>Рабочий номер +1 (312) 555-0100 · A2P одобрен (демо)</h3>' + keys.map(function (k) {
    var t = S.sms[k], last = t.msgs[t.msgs.length - 1], c = C[k];
    return '<button class="card row" style="width:100%;text-align:left" data-act="thread" data-c="' + k + '"><div class="grow"><div class="ttl">' + esc(c.company) +
      (t.unread ? ' <span class="tag red">новое</span>' : '') + (c.stopped ? ' <span class="tag">STOP</span>' : '') + '</div>' +
      '<div class="sub">' + (last[0] === 'out' ? 'Вы: ' : '') + esc(last[1]) + '</div>' +
      (t.unread && t.drafts.length ? '<div class="ai" style="margin-top:4px">✦ Ответ готов</div>' : '') + '</div><span class="sub">' + esc(last[2]) + '</span></button>';
  }).join('');
}

// ---------- шторки ----------
function sheet(html) {
  closeSheet();
  var bg = document.createElement('div'); bg.className = 'sheet-bg'; bg.id = 'sbg'; bg.dataset.act = 'close';
  var sh = document.createElement('div'); sh.className = 'sheet'; sh.id = 'sheet'; sh.innerHTML = '<div class="grab"></div>' + html;
  document.body.appendChild(bg); document.body.appendChild(sh);
}
function closeSheet() { ['#sbg', '#sheet'].forEach(function (s) { var e = $(s); if (e) e.remove(); }); }

function contactSheet(k, ev) {
  var c = C[k];
  var hist = (S.hist[k] || []).concat(c.history);
  var prom = S.promises.filter(function (p) { return p.c === k && !p.done; });
  var actions = '<div class="row" style="margin:12px 0">' +
    '<button class="btn" style="flex:1" data-act="call" data-c="' + k + '"' + (ev ? ' data-id="' + ev.id + '"' : '') + '>' + ICON.phone + 'Позвонить</button>' +
    '<button class="btn ghost" style="flex:1" data-act="thread" data-c="' + k + '">SMS</button>' +
    (ev && ev.type === 'meet' ? '<a class="btn ghost" style="flex:1;text-decoration:none" href="' + c.meet + '" target="_blank" rel="noopener">Meet</a>' : '') + '</div>';
  sheet('<h2>' + esc(c.company) + '</h2><div class="sub">' + plural(c.points, 'точка', 'точки', 'точек') + ' · ' + esc(c.phone) + '</div>' + actions +
    (ev && !S.done[ev.id] ? '<button class="btn ok wide" style="margin-bottom:12px" data-act="markdone" data-id="' + ev.id + '">Отметить «' + esc(ev.k) + '» сделанным</button>' : '') +
    '<div class="card"><div class="ai">Итог прошлого разговора</div><div style="margin-top:4px">' + esc(lastOf(k)) + '</div></div>' +
    '<div class="card"><dl class="kv"><dt>Контакт</dt><dd>' + esc(c.person) + ', ' + esc(c.role) + '</dd><dt>Решает</dt><dd>' + esc(c.decides) + '</dd>' +
    '<dt>Связь</dt><dd>' + esc(c.prefers) + '</dd><dt>Цели</dt><dd>' + esc(c.goals) + '</dd><dt>Проблемы</dt><dd>' + esc(c.problems) + '</dd>' +
    '<dt>Возможности</dt><dd>' + esc(c.opps) + '</dd></dl></div>' +
    '<h3>Точки в Google</h3><div class="card">' + c.locations.map(function (l) {
      return '<div class="row" style="padding:3px 0"><div class="grow">' + esc(l[0]) + '</div><span class="tag ' + (l[1] < 4.3 ? 'red' : 'green') + '">★ ' + l[1] + '</span><span class="sub" style="width:84px;text-align:right">' + l[2] + ' отзывов</span></div>';
    }).join('') + '</div>' +
    (prom.length ? '<h3>Договоренности</h3>' + prom.map(function (p) { return '<div class="card"><div class="ttl">' + esc(p.text) + '</div><div class="sub">' + esc(p.due) + ' · ' + esc(p.owner) + '</div></div>'; }).join('') : '') +
    '<h3>История</h3><div class="hist">' + hist.map(function (h) { return '<div><small>' + esc(h[0]) + ' · ' + esc(h[1]) + '</small>' + esc(h[2]) + '</div>'; }).join('') + '</div>');
}

function threadSheet(k) {
  var c = C[k];
  var t = S.sms[k] || (S.sms[k] = { unread: 0, msgs: [], drafts: ['Здравствуйте, ' + c.person.split(' ')[0] + '! Это Джастин из Apex. Удобно созвониться сегодня? — Джастин, Apex'] });
  t.unread = 0; t.di = t.di || 0; save(); render();
  var body;
  if (c.stopped) {
    body = '<div class="card" style="border-color:#F1C3BA;background:#FDF3F1"><div class="ttl" style="color:var(--red)">Клиент отписался (STOP)</div><div class="sub">Отправка SMS запрещена, все запланированные сообщения отменены автоматически. Можно только позвонить.</div></div>';
  } else {
    body = '<div class="field"><label><span class="ai">✦ Черновик · учтена вся история клиента</span></label><textarea id="draft" rows="4">' + esc(t.drafts[t.di % t.drafts.length] || '') + '</textarea></div>' +
      '<div class="row"><button class="btn ghost" style="flex:1" data-act="redraft" data-c="' + k + '"' + (t.drafts.length < 2 ? ' disabled' : '') + '>Другой вариант</button>' +
      '<button class="btn" style="flex:1" data-act="send" data-c="' + k + '">Отправить</button></div>' +
      '<p class="sub" style="margin-top:10px">Уходит только после нажатия. Через GHL с рабочего номера Apex. Ответ STOP обрабатывается автоматически.</p>';
  }
  sheet('<h2>' + esc(c.company) + '</h2><div class="sub">' + esc(c.person) + ' · ' + esc(c.phone) + '</div>' +
    '<div class="bubbles">' + t.msgs.map(function (m) { return '<div class="bub ' + m[0] + '">' + esc(m[1]) + '<small>' + esc(m[2]) + '</small></div>'; }).join('') + '</div>' + body);
}

function profileSheet() {
  sheet('<h2>' + esc(S.user.name) + '</h2><div class="sub">' + esc(S.user.email) + '</div>' +
    '<div class="card" style="margin-top:12px"><dl class="kv"><dt>Календари</dt><dd>Google (рабочий), GHL, личный (только занятость)</dd><dt>Номер</dt><dd>+1 (312) 555-0100 · SHAKEN/STIR ✓ · A2P ✓</dd><dt>Звонки</dt><dd>через Lead Connector (GHL)</dd></dl></div>' +
    pushCard() +
    '<p class="sub">Это демо: данные вымышленные, звонки, SMS и итоги имитируются. Изменения хранятся только на этом устройстве.</p>' +
    '<button class="btn ghost wide" data-act="reset" style="margin-bottom:8px">Сбросить демо-данные</button>' +
    '<button class="btn ghost wide" data-act="logout">Выйти</button>');
  $('#sheet').dataset.kind = 'profile';
}

// ---------- звонок (мок Lead Connector) и итог ----------
// ---------- настоящий звонок через телефон (tel:) ----------
// Рабочая версия: звонок через Lead Connector / GHL с рабочего номера Apex и с записью.
// Сейчас: звонит сам iPhone с SIM-карты, звонок попадает в «Недавние»; длительность считаем по времени вне приложения.
var pending = null;
function startCall(k, evId, ph) {
  closeSheet(); hidePush();
  var phone = k ? C[k].phone : ph;
  var digits = String(phone || '').replace(/[^\d+]/g, '');
  if (digits.replace(/\D/g, '').length < 7) return toast('Неверный номер');
  if (!k) k = findContact(phone);
  pending = { k: k, evId: evId || null, ph: phone, t0: Date.now(), left: false };
  sessionStorage.setItem('pendingCall', JSON.stringify(pending));
  (window.__dialHook || function (u) { location.href = u; })('tel:' + digits); // хук только для автотестов
  // Если iOS-окно «Позвонить?» отменили, приложение не уходит в фон — звонка не было
  setTimeout(function () { if (pending && !pending.left && !document.hidden) { pending = null; sessionStorage.removeItem('pendingCall'); } }, 6000);
}
document.addEventListener('visibilitychange', function () {
  if (!pending) { try { pending = JSON.parse(sessionStorage.getItem('pendingCall')); } catch (e) {} }
  if (!pending) return;
  if (document.hidden) { pending.left = true; pending.tl = pending.tl || Date.now(); sessionStorage.setItem('pendingCall', JSON.stringify(pending)); return; }
  if (!pending.left) return;
  var p = pending; pending = null; sessionStorage.removeItem('pendingCall');
  var sec = Math.max(0, Math.round((Date.now() - (p.tl || p.t0)) / 1000) - 3);
  var cid = logCall(p.k, 'out', sec, { phone: p.ph, personal: true });
  render();
  if (p.k) outcomeSheet(p.k, p.evId, sec < 15, cid, sec); else toast('Звонок записан в журнал · ≈ ' + dur(sec));
});

function outcomeSheet(k, evId, noAnswer, cid, sec) {
  var c = C[k];
  var sm = noAnswer ? { text: '', outcome: 'Не дозвонился', next: 'Перезвонить', date: 'сегодня, через 2 часа', tasks: [['Перезвонить ' + c.person, 'Джастин']] }
    : { text: '', outcome: 'Договорились', next: '', date: '', tasks: [] };
  var steps = [['Звонок с телефона · ≈ ' + dur(sec || 0) + '. Записи нет, итог вручную', 1]];
  noAnswer = true; // без записи: ИИ-итога нет
  sheet('<h2>Итог звонка</h2><div class="sub">' + esc(c.company) + ' · ' + esc(c.person) + '</div><div class="steps2" id="osteps">' +
    steps.map(function (s, i) { return '<div data-i="' + i + '" class="' + (s[1] ? 'ok' : '') + '">' + (s[1] ? '<span class="dot-ok"></span>' : '<span class="spin"></span>') + esc(s[0]) + '</div>'; }).join('') +
    '</div><div id="oform"></div>');
  var i = 0;
  (function tick() {
    var row = document.querySelector('#osteps [data-i="' + i + '"]');
    if (row && !noAnswer) { row.className = 'ok'; row.firstChild.className = 'dot-ok'; }
    i++;
    if (!noAnswer && i < steps.length) return setTimeout(tick, 650);
    renderOutcome(k, evId, sm, noAnswer, cid);
  })();
}

function renderOutcome(k, evId, sm, noAnswer, cid) {
  var f = $('#oform'); if (!f) return;
  var outs = ['Договорились', 'Перезвонить', 'Отказ', 'Не дозвонился'];
  f.innerHTML = (noAnswer ? '<div class="field"><label>Заметка о разговоре</label><textarea id="onote" rows="3" placeholder="О чем договорились"></textarea></div>' :
    '<div class="card"><div class="ai">✦ Итог · ляжет в карточку CRM</div><div style="margin-top:4px">' + esc(sm.text) + '</div></div>') +
    '<h3>Исход</h3><div class="chips" id="ochips">' + outs.map(function (o) { return '<button data-act="chip" data-v="' + o + '" class="' + (o === sm.outcome ? 'on' : '') + '">' + o + '</button>'; }).join('') + '</div>' +
    '<h3>Следующий шаг</h3><div class="field"><label>Что</label><input id="onext" value="' + esc(sm.next) + '"></div><div class="field"><label>Когда</label><input id="odate" value="' + esc(sm.date) + '"></div>' +
    (sm.tasks.length ? '<h3>Задачи в CRM</h3>' : '') + sm.tasks.map(function (t) { return '<div class="card row"><div class="grow">' + esc(t[0]) + '</div><span class="tag ' + (t[1] === 'Джастин' ? 'orange' : 'blue') + '">' + esc(t[1]) + '</span></div>'; }).join('') +
    '<button class="btn ok wide" style="margin-top:12px" data-act="confirm">Сохранить</button>';
  f._ctx = { k: k, evId: evId, sm: sm, cid: cid };
}

function confirmOutcome() {
  var f = $('#oform'), x = f._ctx, c = C[x.k];
  var out = (document.querySelector('#ochips .on') || {}).dataset; out = out ? out.v : x.sm.outcome;
  var next = $('#onext').value.trim(), date = $('#odate').value.trim(), note = $('#onote') ? $('#onote').value.trim() : '';
  if (next && !x.sm.tasks.length) x.sm.tasks = [[next, 'Джастин']];
  if (note) x.sm.text = note;
  S.calls.forEach(function (y) { if (y.id === x.cid) { y.sum = note || null; if (out === 'Не дозвонился') y.noanswer = true; } });
  if (x.evId) S.done[x.evId] = true;
  S.promises.forEach(function (p) { if (p.c === x.k && p.owner === 'Джастин' && /ерезвон|озвон|огласовать/.test(p.text)) p.done = true; });
  x.sm.tasks.forEach(function (t) { S.promises.unshift({ id: 'n' + (S.seq++), c: x.k, text: t[0], due: date, owner: t[1], done: false }); });
  (S.hist[x.k] = S.hist[x.k] || []).unshift(['сегодня ' + nowHM(), 'Звонок', out + (x.sm.text ? '. ' + x.sm.text : '') + (next ? ' Дальше: ' + next + (date ? ', ' + date : '') + '.' : '')]);
  (S.last = S.last || {})[x.k] = x.sm.text || (out + ' · ' + nowHM() + '.');
  save(); closeSheet(); render(); scheduleDay().catch(function () {});
  toast(x.sm.tasks.length ? 'Сохранено · ' + plural(x.sm.tasks.length, 'задача создана', 'задачи созданы', 'задач создано') : 'Сохранено в журнале');
}

// ---------- пуш-напоминание (мок; в рабочей версии — Web Push с сервера) ----------
var pushT = null;
function schedulePush(ms) {
  clearTimeout(pushT);
  pushT = setTimeout(function () {
    var e = DEMO.events.filter(function (e) { return e.type === 'promised' && !S.done[e.id]; })[0];
    if (!e || $('#call') || $('#sheet')) return;
    var c = C[e.c];
    hidePush();
    var el = document.createElement('div'); el.className = 'push'; el.id = 'push';
    el.innerHTML = '<div class="push-h"><span class="a">A</span>APEX · ПОРА ЗВОНИТЬ<span class="t">сейчас</span></div>' +
      '<b>' + esc(c.company) + ' · ' + plural(c.points, 'точка', 'точки', 'точек') + '</b><p>Обещал перезвонить в ' + e.time + '. Прошлый раз: ' + esc(lastOf(e.c)) + '</p>' +
      '<div class="acts"><button class="btn" data-act="call" data-c="' + e.c + '" data-id="' + e.id + '">Позвонить</button><button class="btn ghost" data-act="snooze">Через 15 мин</button></div>';
    document.body.appendChild(el);
  }, ms);
}
function hidePush() { var p = $('#push'); if (p) p.remove(); }

function toast(t) {
  var old = $('.toast'); if (old) old.remove();
  var el = document.createElement('div'); el.className = 'toast'; el.textContent = t; document.body.appendChild(el);
  setTimeout(function () { el.remove(); }, 2600);
}

// ---------- обработчики ----------
document.addEventListener('click', function (ev) {
  var b = ev.target.closest('[data-act]'); if (!b) return;
  var d = b.dataset, a = d.act;
  if (a === 'login') { S.user = DEMO.user; save(); start(); }
  else if (a === 'tab') { S.tab = d.v; save(); render(); scrollTo(0, 0); }
  else if (a === 'mode') { S.mode = d.v; save(); render(); }
  else if (a === 'close') closeSheet();
  else if (a === 'contact') contactSheet(d.c);
  else if (a === 'event') {
    var e = DEMO.events.filter(function (x) { return x.id === d.id; })[0];
    if (e.type === 'sms') threadSheet(e.c); else contactSheet(e.c, e);
  }
  else if (a === 'markdone') { S.done[d.id] = true; save(); closeSheet(); render(); toast('Отмечено'); scheduleDay().catch(function () {}); }
  else if (a === 'call') startCall(d.c || null, d.id, d.ph);
  else if (a === 'dial') startCall(null, null, $('#dialnum').value);
  else if (a === 'cf') { S.cf = d.v; save(); render(); }
  else if (a === 'callinfo') callInfoSheet(d.id);
  else if (a === 'chip') { document.querySelectorAll('#ochips button').forEach(function (x) { x.classList.toggle('on', x === b); }); }
  else if (a === 'voice') {
    b.textContent = '● Слушаю…'; b.disabled = true;
    setTimeout(function () { var i = $('#odate'); if (i) { i.value = 'пн, 10:00'; b.textContent = '🎙 Исправить голосом'; b.disabled = false; toast('«Перенеси на понедельник 10 утра» → дата изменена'); } }, 1600);
  }
  else if (a === 'confirm') confirmOutcome();
  else if (a === 'toggle') { S.promises.forEach(function (p) { if (p.id === d.id) p.done = !p.done; }); save(); render(); }
  else if (a === 'thread') threadSheet(d.c);
  else if (a === 'redraft') { var t = S.sms[d.c]; t.di = (t.di + 1) % t.drafts.length; $('#draft').value = t.drafts[t.di]; }
  else if (a === 'send') {
    var txt = $('#draft').value.trim(); if (!txt) return;
    var th = S.sms[d.c]; th.msgs.push(['out', txt, nowHM()]); th.drafts = [];
    DEMO.events.forEach(function (x) { if (x.c === d.c && x.type === 'sms') S.done[x.id] = true; });
    save(); threadSheet(d.c); toast('Отправлено через GHL с рабочего номера');
  }
  else if (a === 'snooze') {
    hidePush(); var t15 = new Date(Date.now() + 15 * 60000), hm = pad(t15.getHours()) + ':' + pad(t15.getMinutes());
    var pe = DEMO.events.filter(function (x) { return x.type === 'promised' && !S.done[x.id]; })[0];
    if (S.pushSub && pe) { pushLater(900, 'Apex · пора звонить', C[pe.c].company + ' · ' + pe.k + ' (отложено)', './#ev=' + pe.id, pe.id + '-snooze'); toast('Напомню в ' + hm + ' системным уведомлением'); }
    else { toast('Напомню в ' + hm + ' (в демо через 20 сек)'); schedulePush(20000); }
  }
  else if (a === 'profile') profileSheet();
  else if (a === 'push-on') enablePush();
  else if (a === 'push-off') disablePush();
  else if (a === 'push-test') testPush();
  else if (a === 'reset') { var u = S.user; S = fresh(); S.user = u; save(); closeSheet(); render(); toast('Демо-данные сброшены'); schedulePush(1500); }
  else if (a === 'logout') { if (S.pushSub) disablePush(); S.user = null; save(); closeSheet(); hidePush(); renderLogin(); }
});

boot();
})();
