(function () {
'use strict';
var KEY = 'apex-bridge-demo-en-v1';
var VERSION = 'v16';
// Push server (push/server.mjs on the VPS). Empty = push disabled.
var PUSH_API = 'https://push.hor1zon.tech';
// Backend API: local server when the app itself runs on localhost (npm run dev in server/)
var API = (function () { try { return localStorage.getItem('apex.api'); } catch (e) { return null; } })() || (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? 'http://' + location.hostname + ':8791' : PUSH_API);
var C = DEMO.contacts;
var S; // state (copy of demo data + user actions), kept in localStorage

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
  if (!S.calls) { S.calls = seedCalls(); S.cf = 'all'; } // migrate from an older demo version
}
function save() { localStorage.setItem(KEY, JSON.stringify(S)); }
function lastOf(k) { return (S.last && S.last[k]) || C[k].last; }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function $(sel) { return document.querySelector(sel); }
function nowHM() { var d = new Date(); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
function pad(n) { return (n < 10 ? '0' : '') + n; }
function plural(n, one, few, many) { return n + ' ' + (n === 1 ? one : many); }

var ICON = {
  phone: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1A17 17 0 0 1 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1z"/></svg>',
  today: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  call: '<svg viewBox="0 0 24 24"><path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1A17 17 0 0 1 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1z"/></svg>',
  deals: '<svg viewBox="0 0 24 24"><path d="M9 11l3 3 8-8"/><path d="M20 12v6a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3h9"/></svg>',
  sms: '<svg viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg>',
  log: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
};

// ---------- iOS viewport workaround ----------
// iOS standalone gets the viewport height right only when the document scrolls, so main gets
// min-height = screen - header + 1px (CSS). The header height is measured here.
function fitMain() {
  var h = document.querySelector('.top');
  if (h) document.documentElement.style.setProperty('--hdr', Math.round(h.getBoundingClientRect().height) + 'px');
}
window.addEventListener('resize', fitMain);
function viewportInfo() {
  return 'inner ' + innerWidth + '×' + innerHeight + ' · screen ' + screen.width + '×' + screen.height +
    ' · vv ' + Math.round(window.visualViewport ? visualViewport.height : 0) + ' · client ' + document.documentElement.clientHeight +
    ' · root ' + Math.round(document.getElementById('root').getBoundingClientRect().height) + ' · safe ' + safe();
}
function safe() {
  var p = document.createElement('div');
  p.style.cssText = 'position:fixed;visibility:hidden;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)';
  document.body.appendChild(p); var cs = getComputedStyle(p), r = parseInt(cs.paddingTop) + '/' + parseInt(cs.paddingBottom); p.remove(); return r;
}

// ---------- boot ----------
// ---------- backend (server/): optional, turned on from the profile ----------
// In demo deployments the server runs on mock GHL data and allows a dev sign-in; with real
// credentials it redirects to Google sign-in limited to @apexlocallabs.com.
function srv(path, body) {
  var h = { 'Authorization': 'Bearer ' + ((S.srv && S.srv.token) || '') };
  if (body) h['Content-Type'] = 'application/json';
  return fetch(API + path, body ? { method: 'POST', headers: h, body: JSON.stringify(body) } : { headers: h })
    .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) {
      if (r.status === 401 && S.srv) { signedOut('Your access was revoked or your session ended. Ask the admin for a new sign-in link.'); }
      if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; }); });
}
function srvConnect() {
  fetch(API + '/api/health').then(function (r) { return r.json(); }).then(function (h) {
    if (!h.devLogin && !h.google) { toast('Ask the admin for a sign-in link'); return; }
    if (!h.devLogin) { location.href = API + '/auth/google?return=' + encodeURIComponent(location.href.split('#')[0]); return; }
    return fetch(API + '/auth/dev', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: S.user && S.user.email }) })
      .then(function (r) { return r.json(); }).then(function (j) {
        if (!j.token) throw new Error(j.error || 'sign-in failed');
        S.srv = { token: j.token }; save();
        if (S.pushSub) srv('/api/push/subscribe', { sub: S.pushSub }).catch(function () {});
        return srvSync(true);
      });
  }).catch(function (e) { toast('Server: ' + e.message); });
}
function srvDisconnect() {
  var real = S.srv && S.srv.last; if (S.srv) srv('/api/logout', {}).catch(function () {});
  S.srv = null;
  if (real) { var u = S.user, push = S.pushSub; S = fresh(); S.user = u; S.pushSub = push; save(); location.reload(); return; } // back to the demo data
  save(); rerenderOpen(); toast('Disconnected from the server');
}
// Real CRM data (source "ghl") replaces the demo timeline and tasks; mock server data is merged into the demo.
function applyReal(d) {
  if (!d || (d.source !== 'ghl' && d.source !== 'mock')) return;
  Object.keys(d.contacts || {}).forEach(function (id) {
    var c = d.contacts[id];
    C[id] = { company: c.company, person: c.person, phone: c.phone, mode: 'sales', points: 0, role: c.role || '', last: c.last || 'No notes yet', goals: '', problems: '', decides: '', prefers: '',
      locations: [], opps: '', history: c.history || [], stopped: c.stopped, url: c.url, live: true };
  });
  var keep = {};
  Object.keys(d.sms || {}).forEach(function (id) {
    if (!C[id]) return;
    var t = d.sms[id], old = S.sms[id] && S.sms[id].live ? S.sms[id] : null;
    var same = old && old.ts === t.ts, read = old && old.readTs && t.ts && t.ts <= old.readTs;
    keep[id] = { live: true, ts: t.ts, readTs: old ? old.readTs : 0, unread: t.lastDir === 'outbound' || read ? 0 : t.unread,
      msgs: same ? old.msgs : (t.last ? [[t.lastDir === 'outbound' ? 'out' : 'in', t.last, when(t.ts)]] : []), drafts: same ? old.drafts : [], di: 0 };
  });
  S.sms = keep;
  // keep only calls made from this phone to CRM contacts (demo seed calls go away)
  var seen = {}; S.calls.forEach(function (x) { if (x.seen) seen[x.id] = true; });
  S.calls = S.calls.filter(function (x) { return !x.crm && x.personal && (!x.c || (C[x.c] && C[x.c].live)); }).concat((d.calls || []).filter(function (x) { return x.source === 'ghl'; }).map(function (x) {
    return { id: x.id, c: x.c, dir: x.dir, ts: x.ts, dur: x.dur || 0, rec: x.rec, norec: x.noRecording, sum: x.summary || null, phone: x.phone || (C[x.c] && C[x.c].phone) || '', crm: true, seen: !!seen[x.id],
      review: x.needsConfirm ? { outcome: x.outcome, next: x.next || '', due: x.due || '', promises: x.promises || [] } : null };
  }));
  S.last = {};
  DEMO.events = (d.events || []).filter(function (e) { return C[e.c]; }).map(function (e) { return { id: e.id, time: e.time, type: e.type, c: e.c, k: e.k, s: e.d || '', mode: 'sales' }; });
  DEMO.busy = (d.busy || []).map(function (b) { return { from: b.from, to: b.to, label: b.what }; });
  DEMO.conflicts = (d.conflicts || []).filter(function (x) { return C[x.c]; }).map(function (x) {
    var e = DEMO.events.filter(function (y) { return y.id === x.ev; })[0];
    return { time: e ? e.time : x.suggest, c: x.c, text: x.text + ' · suggest ' + x.suggest };
  });
  S.promises = (d.promises || []).filter(function (p) { return C[p.c]; }).map(function (p) {
    var dd = p.due ? new Date(p.due) : null;
    return { id: p.id, c: p.c, text: p.text, due: !dd ? '' : isNaN(dd) ? String(p.due) : dd.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), owner: p.owner || 'Justin', done: p.done, srv: true };
  });
  S.mode = 'sales';
}
function srvSync(loud) {
  if (!S.srv) return Promise.resolve();
  return srv('/api/day').then(function (d) {
    var added = 0;
    if (d.source === 'ghl' || d.source === 'mock') { S.srv.last = d; applyReal(d); }
    Object.keys(d.contacts || {}).forEach(function (id) {
      if (C[id]) return;
      var c = d.contacts[id];
      C[id] = { company: c.company, person: c.person, phone: c.phone, mode: 'sales', points: 0, role: '', last: '', goals: '', problems: '', decides: '', prefers: '', locations: [], opps: '', history: [], stopped: c.stopped };
    });
    if (d.source !== 'ghl' && d.source !== 'mock') (d.promises || []).forEach(function (p) {
      var local = String(p.id).replace(/^task_/, '');
      if (!C[p.c] || S.promises.some(function (x) { return x.id === p.id || x.id === local || (x.c === p.c && x.text === p.text); })) return;
      S.promises.push({ id: p.id, c: p.c, text: p.text, due: p.due ? new Date(p.due).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '', owner: p.owner || 'Justin', done: p.done, srv: true });
      added++;
    });
    S.srv.day = { at: Date.now(), source: d.source, contacts: Object.keys(d.contacts || {}).length, tasks: (d.promises || []).length, calls: (d.calls || []).length, safety: d.safety, busy: d.busy, conflicts: (d.conflicts || []).length };
    save(); render(); rerenderOpen();
    if (loud) toast('Synced with the server' + (added ? ' · ' + plural(added, 'new task', 'new tasks', 'new tasks') : ''));
  }).catch(function (e) { if (loud) toast('Server: ' + e.message); });
}
function srvCard() {
  if (!S.srv) return '<div class="card"><div class="ttl">Server</div><p class="sub">Connect to the Apex Bridge server: calls and confirmed summaries go to the CRM (GHL), tasks come from it.</p><button class="btn wide" data-act="srv-on">Connect</button></div>';
  var d = S.srv.day, s = d && d.safety;
  return '<div class="card"><div class="ttl">Server connected' + (d && d.source === 'ghl' ? ' · live CRM data' : ' · demo data') + '</div><p class="sub">' +
    (d ? 'Last sync ' + new Date(d.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) + ' · ' + plural(d.tasks, 'task', 'tasks', 'tasks') + ' · ' + plural(d.calls, 'call', 'calls', 'calls') + ' this week' : 'Not synced yet') +
    (s && s.safeMode ? '<br>Safe mode: only "' + esc(s.testContact) + '" can be called or texted.' : '') + (s && !s.smsEnabled ? '<br>SMS are off until A2P is approved.' : '') +
    '</p><div class="row"><button class="btn ghost" style="flex:1" data-act="srv-sync">Sync now</button><button class="btn ghost" style="flex:1" data-act="srv-off">Disconnect</button></div></div>';
}
function srvSafeBlocks(k) {
  var s = S.srv && S.srv.day && S.srv.day.safety;
  return Boolean(s && s.safeMode && k && C[k] && C[k].person !== s.testContact);
}

function boot() {
  load();
  var tm = location.hash.match(/^#token=([\w-]+)/); // back from Google sign-in on the server
  if (tm) { S.srv = { token: tm[1] }; save(); history.replaceState(null, '', location.pathname + location.search); }
  var standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  var isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!standalone && isIOS && !sessionStorage.getItem('skipInstall')) {
    $('#install').hidden = false;
    $('#open-anyway').onclick = function () { sessionStorage.setItem('skipInstall', '1'); $('#install').hidden = true; start(); };
  } else start();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
}

var POLL_MS = Number((function () { try { return localStorage.getItem('apex.poll'); } catch (e) { return 0; } })()) || 60000;
setInterval(function () { if (!S.srv || document.hidden) return; if ($('#sheet')) srv('/api/me').catch(function () {}); else srvSync(); }, POLL_MS);
document.addEventListener('visibilitychange', function () { if (!document.hidden && S.srv) srvSync(); });
function start() {
  if (!S.user && S.srv && S.srv.token) {
    $('#root').innerHTML = '<div class="screen dark"><h1>Signing in…</h1></div>';
    srv('/api/me').then(function (me) { var nm = me.name || me.email.split('@')[0]; S.user = { name: nm.charAt(0).toUpperCase() + nm.slice(1), email: me.email }; save(); start(); toast('Signed in as ' + me.email); })
      .catch(function () { S.srv = null; save(); renderLogin(); });
    return;
  }
  if (!S.user) return renderLogin();
  if (S.srv && S.srv.last) applyReal(S.srv.last);
  render();
  srvSync();
  if (!openFromHash()) schedulePush(1500);
}

// Opened from a notification: ./#ev=e1 or ./#c=lakeview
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

// ---------- real push notifications ----------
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
  // Ask for permission only on a tap, otherwise iOS refuses
  Notification.requestPermission().then(function (p) {
    if (p !== 'granted') throw new Error('Notifications not allowed');
    return Promise.all([navigator.serviceWorker.ready, api('/vapid')]);
  }).then(function (r) {
    return r[0].pushManager.getSubscription().then(function (old) {
      return old || r[0].pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToU8(r[1].key) });
    });
  }).then(function (sub) {
    S.pushSub = sub.toJSON(); save();
    if (S.srv) srv('/api/push/subscribe', { sub: S.pushSub }).catch(function () {});
    return scheduleDay();
  }).then(function (n) {
    rerenderOpen(); toast('Notifications on · reminders today: ' + n);
  }).catch(function (e) { toast('Failed: ' + e.message); rerenderOpen(); });
}
function disablePush() {
  var sub = S.pushSub; S.pushSub = null; save(); rerenderOpen();
  if (sub) api('/cancel', { sub: sub }).catch(function () {});
  navigator.serviceWorker.ready.then(function (r) { return r.pushManager.getSubscription(); }).then(function (s) { if (s) s.unsubscribe(); });
  toast('Notifications off');
}
// Reminders for today's tasks: the server sends them on time, even when the app is closed
function scheduleDay() {
  if (!S.pushSub) return Promise.resolve(0);
  var now = new Date(), items = DEMO.events.filter(function (e) { return !S.done[e.id]; }).map(function (e) {
    var t = e.time.split(':'), d = new Date(now); d.setHours(+t[0], +t[1], 0, 0);
    var c = C[e.c];
    return { delay: Math.round((d - now) / 1000), title: 'Apex · ' + (e.type === 'meet' ? 'meeting' : e.type === 'sms' ? 'new SMS' : 'time to call'),
      body: c.company + ' · ' + e.k + '. ' + e.s, url: './#ev=' + e.id, tag: e.id };
  }).filter(function (x) { return x.delay > 30; });
  return api('/schedule', { sub: S.pushSub, items: items, replace: true }).then(function (r) { return r.scheduled; });
}
function pushLater(sec, title, body, url, tag) {
  if (!S.pushSub) return Promise.reject(new Error('notifications are off'));
  return api('/schedule', { sub: S.pushSub, items: [{ delay: sec, title: title, body: body, url: url, tag: tag }] });
}
function testPush() {
  var c = C.lakeview;
  pushLater(60, 'Apex · time to call', c.company + ' · promised a callback. Last time: ' + lastOf('lakeview'), './#ev=e1', 'test')
    .then(function () { toast('Arrives in 1-2 minutes. You can close the app and lock the phone'); })
    .catch(function (e) { toast('Error: ' + e.message); });
}
function pushCard() {
  var st = pushState();
  if (st === 'nosrv' || st === 'unsupported') return '';
  var t = {
    install: ['Notifications', 'On iPhone, notifications only work for apps added to the Home Screen. Add it and open it from the icon.', ''],
    denied: ['Notifications blocked', 'Turn them on in Settings → Notifications → Apex.', ''],
    off: ['Push notifications', 'Reminders reach your lock screen at the right minute, even when the app is closed.', '<button class="btn wide" data-act="push-on">Turn on notifications</button>'],
    on: ['Notifications on', "Reminders for today's tasks are scheduled on the server.", '<div class="row"><button class="btn ghost" style="flex:1" data-act="push-test">Test in 1 min</button><button class="btn ghost" style="flex:1" data-act="push-off">Turn off</button></div>'],
  }[st];
  return '<div class="card"><div class="ttl">' + t[0] + '</div><div class="sub" style="margin:2px 0 ' + (t[2] ? '10px' : '0') + '">' + t[1] + '</div>' + t[2] + '</div>';
}
function rerenderOpen() { if ($('#sheet') && $('#sheet').dataset.kind === 'profile') profileSheet(); else render(); }

// ---------- sign-in ----------
function renderLogin() {
  var msg = sessionStorage.getItem('apex.msg'); sessionStorage.removeItem('apex.msg');
  $('#root').innerHTML =
    '<div class="screen dark"><img src="icons/icon-192.png" alt=""><h1>Apex Bridge</h1>' +
    '<p>Apex team members only</p>' + (msg ? '<p class="notice">' + esc(msg) + '</p>' : '') +
    '<p class="small" style="max-width:290px">To sign in, open the sign-in link your admin sent you on this phone.</p>' +
    '<button class="link" data-act="login" style="margin-top:18px">Look around in demo mode</button></div>';
}
// Signed out by the server: forget everything from the CRM and show the sign-in screen.
function signedOut(msg) {
  var push = S.pushSub; S = fresh(); S.pushSub = push; save();
  sessionStorage.setItem('apex.msg', msg); location.replace(location.pathname);
}

// ---------- main screen ----------
var TABS = [['today', 'Today', ICON.today], ['call', 'Call', ICON.call], ['log', 'Calls', ICON.log], ['deals', 'Tasks', ICON.deals], ['sms', 'SMS', ICON.sms]];

var lastTab = null;
function render() {
  var keep = lastTab === S.tab ? window.scrollY : 0;
  var d = new Date().toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long' });
  var missed = S.calls.filter(function (x) { return x.dir === 'missed' && !x.seen; }).length;
  var unread = Object.keys(S.sms).reduce(function (n, k) { return n + (S.sms[k].unread || 0); }, 0);
  $('#root').innerHTML =
    '<header class="top"><div class="top-row"><div><small>' + esc(d.charAt(0).toUpperCase() + d.slice(1)) + '</small>' +
    '<h2>' + (S.mode === 'sales' ? 'Sales' : 'Clients') + (S.srv && S.srv.last ? (S.srv.last.source === 'ghl' ? '<span class="demo" style="background:#2E9E6B;color:#fff">LIVE</span>' : '<span class="demo" style="background:#6B5BD6;color:#fff">TEST CRM</span>') : '<span class="demo">DEMO</span>') + '</h2></div>' +
    '<button class="ava" data-act="profile">' + esc(S.user.name.charAt(0)) + '</button></div>' +
    '<div class="seg"><button data-act="mode" data-v="sales" class="' + (S.mode === 'sales' ? 'on' : '') + '">Sales</button>' +
    '<button data-act="mode" data-v="account" class="' + (S.mode === 'account' ? 'on' : '') + '">Clients</button></div></header>' +
    '<main>' + ({ today: viewToday, call: viewCall, log: viewLog, deals: viewDeals, sms: viewSms })[S.tab]() + '</main>' +
    '<nav>' + TABS.map(function (t) {
      return '<button data-act="tab" data-v="' + t[0] + '" class="' + (S.tab === t[0] ? 'on' : '') + '">' + t[2] + t[1] +
        (t[0] === 'sms' && unread ? '<span class="badge">' + unread + '</span>' : '') + (t[0] === 'log' && missed ? '<span class="badge">' + missed + '</span>' : '') + '</button>';
    }).join('') + '</nav>';
  lastTab = S.tab;
  fitMain();
  window.scrollTo(0, keep);
}

function evs() { return DEMO.events.filter(function (e) { return e.mode === S.mode; }); }

function viewToday() {
  var list = evs();
  var calls = list.filter(function (e) { return e.type !== 'meet' && e.type !== 'sms'; }).length;
  var meets = list.filter(function (e) { return e.type === 'meet'; }).length;
  var done = list.filter(function (e) { return S.done[e.id]; }).length;
  var items = list.map(function (e) { return { t: e.time, html: evHtml(e) }; });
  if (S.mode === 'sales') {
    DEMO.busy.forEach(function (b) { items.push({ t: b.from, html: '<div class="slot"><div class="tm">' + b.from + '</div><div class="busy">' + esc(b.label) + ' · until ' + b.to + '<br>No reminders or calls</div></div>' }); });
    DEMO.conflicts.forEach(function (x) {
      items.push({ t: x.time, html: '<div class="slot"><div class="tm">' + x.time + '</div><button class="ev t-risk" data-act="contact" data-c="' + x.c + '"><div class="k">Calendar conflict</div><div class="n">' + esc(C[x.c].company) + '</div><div class="warn">' + esc(x.text) + '</div></button></div>' });
    });
  }
  var n = nowHM();
  items.push({ t: n, html: '<div class="nowline">' + n + '</div>', now: 1 });
  items.sort(function (a, b) { return a.t < b.t ? -1 : a.t > b.t ? 1 : (a.now ? -1 : 1); });
  var toReview = S.calls.filter(function (x) { return x.review; });
  return toReview.map(function (x) { var w = who(x); return '<button class="card review" data-act="callinfo" data-id="' + x.id + '"><div class="ai">✦ Call summary ready</div><div class="ttl">' + esc(w.company) + ' · ' + esc(w.person) + '</div><div class="sub">Check it and confirm: it goes to the CRM with ' + plural(x.review.promises.filter(function (p) { return p.owner !== 'client'; }).length || (x.review.next ? 1 : 0), 'task', 'tasks', 'tasks') + '</div></button>'; }).join('') +
    (pushState() === 'on' ? '' : pushCard()) + '<div class="prog"><span><b>' + plural(calls, 'task', 'tasks', 'tasks') + '</b></span><span><b>' + plural(meets, 'meeting', 'meetings', 'meetings') + '</b></span><span><b>' + done + '</b> done</span></div>' +
    '<div class="tl">' + items.map(function (i) { return i.html; }).join('') + '</div>';
}

function evHtml(e) {
  var c = C[e.c];
  return '<div class="slot"><div class="tm">' + e.time + '</div><button class="ev t-' + e.type + (S.done[e.id] ? ' done' : '') + '" data-act="event" data-id="' + e.id + '">' +
    '<div class="k">' + (S.done[e.id] ? 'Done · ' : '') + esc(e.k) + '</div><div class="n">' + esc(c.company) + (c.points ? ' · ' + plural(c.points, 'location', 'locations', 'locations') : '') + '</div>' +
    (c.live ? '<div class="s">' + esc(c.person) + (c.role ? ', ' + esc(c.role) : '') + (/^https?:/.test(e.s) ? ' · Meet' : '') + '</div>' + (c.last && c.last !== 'No notes yet' ? '<div class="s">Last: ' + esc(c.last) + '</div>' : '') : '<div class="s">' + esc(e.s) + '</div>') + '</button></div>';
}

function liveQueue() {
  var q = (S.srv && S.srv.last && S.srv.last.queue) || [];
  var titles = ['1 · Promised calls today', '2 · New leads', '3 · Clients with a signal'];
  return titles.map(function (t, i) {
    return [t, q.filter(function (x) { return x.group === i + 1 && C[x.c]; }).map(function (x) { return [x.c, x.why, x.id]; })];
  });
}
function viewCall() {
  var groups = S.srv && S.srv.last ? liveQueue() : S.mode === 'sales' ? [
    ['1 · Promised calls today', evs().filter(function (e) { return e.type === 'promised'; }).map(function (e) { return [e.c, e.k + ' · ' + e.time, e.id]; })],
    ['2 · New leads', evs().filter(function (e) { return e.type === 'lead'; }).map(function (e) { return [e.c, e.s, e.id]; })],
    ['3 · Clients with a signal', [['harbor', 'Missed 2 calls · asks to reschedule', 'e4']]],
  ] : [
    ['1 · Promised today', [['nova', 'Approve reply to 2★ review', 'a1'], ['brightside', 'Monthly call · 11:00', 'a2']]],
    ['2 · Churn risk', [['metro', "Didn't open 2 reports, missed a call", 'a3']]],
    ['3 · Client questions', [['summit', '"Why did Evanston drop?"', 'a4']]],
  ];
  return groups.map(function (g) {
    return '<h3>' + g[0] + '</h3>' + (g[1].length ? g[1].map(function (r) {
      var c = C[r[0]], done = S.done[r[2]];
      return '<div class="card"><div class="row"><div class="grow" data-act="contact" data-c="' + r[0] + '"><div class="ttl">' + esc(c.company) + '</div>' +
        '<div class="sub">' + esc(c.person) + (c.role ? ', ' + esc(c.role) : '') + '</div><div class="sub">' + esc(r[1]) + '</div></div>' +
        (done ? '<span class="tag green">Done</span>' : '<button class="btn" data-act="call" data-c="' + r[0] + '" data-id="' + r[2] + '">' + ICON.phone + 'Call</button>') + '</div></div>';
    }).join('') : '<div class="empty">Empty</div>');
  }).join('');
}

// ---------- call log and dialer ----------
function who(x) { return x.c ? C[x.c] : { company: x.phone, person: 'Not in CRM', role: '', phone: x.phone, points: 0 }; }
function dur(s) { return s ? Math.floor(s / 60) + ':' + pad(s % 60) : '0:00'; }
function dayLabel(ts) {
  var d = new Date(ts), t = new Date(); t.setHours(0, 0, 0, 0);
  var diff = Math.round((t - new Date(d).setHours(0, 0, 0, 0)) / 864e5);
  return diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : d.toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long' });
}
// A time for a message: "14:05" today, "Yesterday 14:05" before; text the CRM gave us as is.
function when(ts) {
  if (!ts) return '';
  var n = typeof ts === 'number' ? ts : Date.parse(ts);
  if (isNaN(n)) return String(ts);
  var l = dayLabel(n); return (l === 'Today' ? '' : l + ' ') + hm(n);
}
function hm(ts) { var d = new Date(ts); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
var DIR = {
  in: ['Incoming', '<svg viewBox="0 0 24 24" class="dir in"><path d="M17 7 7 17M7 9v8h8"/></svg>'],
  out: ['Outgoing', '<svg viewBox="0 0 24 24" class="dir out"><path d="M7 17 17 7M9 7h8v8"/></svg>'],
  missed: ['Missed', '<svg viewBox="0 0 24 24" class="dir missed"><path d="M17 7 7 17M7 9v8h8"/></svg>'],
};
function findContact(ph) {
  var d = String(ph).replace(/\D/g, '').slice(-10);
  return Object.keys(C).filter(function (k) { return C[k].phone.replace(/\D/g, '').slice(-10) === d; })[0] || null;
}
function viewLog() {
  var f = S.cf || 'all';
  var list = S.calls.slice().sort(function (a, b) { return b.ts - a.ts; }).filter(function (x) { return f === 'all' || x.dir === f; });
  var chips = [['all', 'All'], ['in', 'Incoming'], ['out', 'Outgoing'], ['missed', 'Missed']].map(function (c) {
    return '<button data-act="cf" data-v="' + c[0] + '" class="' + (f === c[0] ? 'on' : '') + '">' + c[1] + '</button>';
  }).join('');
  var html = '<div class="card dial"><input id="dialnum" type="tel" inputmode="tel" autocomplete="tel" placeholder="Enter a number"><button class="btn" data-act="dial">' + ICON.phone + 'Call</button></div>' +
    '<div class="chips" style="margin:4px 0 10px">' + chips + '</div>', day = '';
  list.forEach(function (x) {
    var l = dayLabel(x.ts); if (l !== day) { day = l; html += '<h3>' + esc(l) + '</h3>'; }
    var w = who(x), st = x.dir === 'missed' ? '<span class="tag red">missed</span>' : x.noanswer ? '<span class="tag">no answer</span>' :
      x.personal ? '<span class="tag orange">from phone</span>' : x.review ? '<span class="tag orange">✦ confirm summary</span>' : x.norec ? '<span class="tag red">no recording</span>' : x.rec ? '<span class="tag green">recorded</span>' : '<span class="tag">no recording</span>';
    html += '<div class="card row' + (x.dir === 'missed' && !x.seen ? ' unseen' : '') + '"><span class="dirw">' + DIR[x.dir][1] + '</span>' +
      '<div class="grow" data-act="callinfo" data-id="' + x.id + '"><div class="ttl' + (x.dir === 'missed' ? ' red' : '') + '">' + esc(w.company) + '</div>' +
      '<div class="sub">' + esc(w.person) + ' · ' + hm(x.ts) + (x.dur ? ' · ' + dur(x.dur) : '') + ' ' + st + '</div></div>' +
      '<button class="iconbtn" data-act="call" data-c="' + (x.c || '') + '" data-ph="' + esc(w.phone) + '" aria-label="Call back">' + ICON.phone + '</button></div>';
  });
  return html + (list.length ? '' : '<div class="empty">No calls</div>');
}
var OUTCOMES = [['agreed', 'Agreed'], ['call_back', 'Call back'], ['declined', 'Declined'], ['no_answer', 'No answer'], ['other', 'Other']];
function reviewSheet(id) {
  var x = S.calls.filter(function (y) { return y.id === id; })[0]; if (!x || !x.review) return;
  var w = who(x), r = x.review;
  sheet('<h2>Call summary</h2><div class="sub">' + esc(w.company) + ' · ' + esc(w.person) + ' · ' + esc(dayLabel(x.ts)) + ', ' + hm(x.ts) + (x.dur ? ' · ' + dur(x.dur) : '') + '</div>' +
    '<div class="card" style="margin-top:12px"><div class="ai">✦ Summary from the recording · not in the CRM until you confirm</div><div style="margin-top:4px">' + esc(x.sum) + '</div></div>' +
    '<h3>Outcome</h3><div class="chips" id="ochips">' + OUTCOMES.map(function (o) { return '<button data-act="chip" data-v="' + o[0] + '" class="' + (o[0] === r.outcome ? 'on' : '') + '">' + o[1] + '</button>'; }).join('') + '</div>' +
    '<h3>Next step</h3><div class="field"><label>What</label><input id="onext" value="' + esc(r.next) + '"></div><div class="field"><label>When</label><input id="odate" value="' + esc(r.due) + '"></div>' +
    (r.promises.length ? '<h3>Promises</h3><p class="sub" style="margin:-4px 2px 8px">Yours become CRM tasks with a due date · the client\'s go into the call note</p>' + r.promises.map(function (p, i) {
      return '<label class="card row promise"><input type="checkbox" data-pi="' + i + '" checked><div class="grow"><div>' + esc(p.text) + (p.due ? ' · <b>' + esc(p.due) + '</b>' : '') + '</div>' +
        '<div class="sub">"' + esc(p.evidence) + '"</div></div><span class="tag ' + (p.owner === 'client' ? 'blue' : 'orange') + '">' + (p.owner === 'client' ? 'Client' : 'Justin') + '</span></label>';
    }).join('') : '') +
    '<div class="field"><label>Correction</label><textarea id="onote" rows="2" placeholder="Anything the summary got wrong"></textarea></div>' +
    (window.SpeechRecognition || window.webkitSpeechRecognition ? '<button class="btn ghost wide" data-act="voice">🎙 Fix by voice</button>' : '') +
    '<button class="btn ok wide" style="margin-top:10px" data-act="review-ok" data-id="' + x.id + '">Confirm · save to the CRM</button>');
}
function reviewConfirm(id) {
  var x = S.calls.filter(function (y) { return y.id === id; })[0]; if (!x || !x.review) return;
  var out = (document.querySelector('#ochips .on') || { dataset: {} }).dataset.v || x.review.outcome;
  var label = (OUTCOMES.filter(function (o) { return o[0] === out; })[0] || [0, out])[1];
  var picked = x.review.promises.filter(function (p, i) { var c = document.querySelector('[data-pi="' + i + '"]'); return c && c.checked; });
  var b = document.querySelector('[data-act="review-ok"]'); if (b) { b.disabled = true; b.textContent = 'Saving…'; }
  srv('/api/calls/' + id + '/confirm', { summary: label + '. ' + x.sum, nextStep: $('#onext').value.trim(), due: $('#odate').value.trim(), note: $('#onote').value.trim(),
    promises: picked.map(function (p) { return { text: p.text, due: p.due, owner: p.owner === 'client' ? 'client' : 'sales' }; }) })
    .then(function (r) { x.review = null; save(); closeSheet(); toast('Saved to the CRM · ' + plural(r && r.tasks != null ? r.tasks : picked.length, 'task', 'tasks', 'tasks')); return srvSync(); })
    .catch(function (e) { toast('CRM: ' + e.message); if (b) { b.disabled = false; b.textContent = 'Confirm · save to the CRM'; } });
}
function callInfoSheet(id) {
  var x = S.calls.filter(function (y) { return y.id === id; })[0]; if (!x) return;
  if (x.review) return reviewSheet(id);
  if (x.dir === 'missed' && !x.seen) { x.seen = true; save(); render(); }
  var w = who(x);
  sheet('<div class="row"><span class="dirw">' + DIR[x.dir][1] + '</span><div class="grow"><h2>' + esc(w.company) + '</h2>' +
    '<div class="sub">' + esc(w.person) + (w.role ? ', ' + esc(w.role) : '') + ' · ' + esc(w.phone) + '</div></div></div>' +
    '<div class="card" style="margin-top:12px"><dl class="kv"><dt>Call</dt><dd>' + DIR[x.dir][0] + (x.noanswer ? ', no answer' : '') + '</dd>' +
    '<dt>When</dt><dd>' + esc(dayLabel(x.ts)) + ', ' + hm(x.ts) + '</dd>' + (x.dur ? '<dt>Duration</dt><dd>' + (x.personal ? '≈ ' : '') + dur(x.dur) + '</dd>' : '') +
    '<dt>Line</dt><dd>' + (x.personal ? 'from this phone (tel:)' : 'Apex work number · GHL') + '</dd></dl></div>' +
    (x.sum ? '<div class="card"><div class="ai">' + (x.personal ? 'Note' : '✦ Summary') + '</div><div style="margin-top:4px">' + esc(x.sum) + '</div></div>' :
      '<div class="card"><span class="tag">no recording</span> <span class="sub">' + (x.dir === 'missed' ? 'Missed call' : x.personal ? "Calls from the phone aren't recorded" : x.dur || x.norec ? 'Recording unavailable' : 'No conversation') + '</span></div>') +
    '<div class="row" style="margin-top:12px"><button class="btn" style="flex:1" data-act="call" data-c="' + (x.c || '') + '" data-ph="' + esc(w.phone) + '">' + ICON.phone + 'Call back</button>' +
    (x.c ? '<button class="btn ghost" style="flex:1" data-act="contact" data-c="' + x.c + '">Profile</button>' : '') + '</div>');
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
    var tag = p.owner === 'Justin' ? 'orange' : p.owner === 'System' ? 'blue' : '';
    return '<div class="card"><div class="row"><button class="chk' + (p.done ? ' on' : '') + '" data-act="toggle" data-id="' + p.id + '" aria-label="Done"></button>' +
      '<div class="grow" data-act="contact" data-c="' + p.c + '"><div class="ttl">' + esc(p.text) + '</div>' +
      '<div class="sub">' + esc(C[p.c].company) + ' · ' + esc(C[p.c].person) + ' · ' + esc(p.due) + '</div></div>' +
      '<span class="tag ' + tag + '">' + esc(p.owner) + '</span></div></div>';
  }
  return '<h3>Open · ' + open.length + '</h3>' + (open.map(row).join('') || '<div class="empty">All done</div>') +
    (done.length ? '<h3>Done</h3>' + done.map(row).join('') : '');
}

function viewSms() {
  var keys = Object.keys(S.sms).sort(function (a, b) { return (S.sms[b].unread || 0) - (S.sms[a].unread || 0); });
  var live = S.srv && S.srv.last, safety = live && S.srv.last.safety;
  if (live && !keys.length) return '<h3>Work number · SMS</h3><div class="empty">No SMS conversations in the CRM yet' + (safety && !safety.smsEnabled ? '.<br>Sending opens after the A2P registration is approved.' : '') + '</div>';
  return '<h3>' + (live ? 'Work number · ' + (safety && safety.smsEnabled ? 'SMS on' : 'sending after A2P approval') : 'Work number +1 (312) 555-0100 · A2P approved (demo)') + '</h3>' + keys.map(function (k) {
    var t = S.sms[k], last = t.msgs[t.msgs.length - 1] || ['in', 'Open to load messages', ''], c = C[k];
    return '<button class="card row" style="width:100%;text-align:left" data-act="thread" data-c="' + k + '"><div class="grow"><div class="ttl">' + esc(c.company) +
      (t.unread ? ' <span class="tag red">new</span>' : '') + (c.stopped ? ' <span class="tag">STOP</span>' : '') + '</div>' +
      '<div class="sub">' + (last[0] === 'out' ? 'You: ' : '') + esc(last[1]) + '</div>' +
      (t.unread && t.drafts.length ? '<div class="ai" style="margin-top:4px">✦ Reply ready</div>' : '') + '</div><span class="sub">' + esc(last[2]) + '</span></button>';
  }).join('');
}

// ---------- sheets ----------
function sheet(html, key) {
  closeSheet();
  var bg = document.createElement('div'); bg.className = 'sheet-bg'; bg.id = 'sbg'; bg.dataset.act = 'close';
  var sh = document.createElement('div'); sh.className = 'sheet'; sh.id = 'sheet'; sh.dataset.key = key || ''; sh.innerHTML = '<div class="grab"></div>' + html;
  document.body.appendChild(bg); document.body.appendChild(sh);
}
// Is this sheet still the one on screen? Answers that come late must not land in another client's sheet.
function isOpen(key) { var s = $('#sheet'); return !!s && s.dataset.key === key; }
function closeSheet() { ['#sbg', '#sheet'].forEach(function (s) { var e = $(s); if (e) e.remove(); }); }

// No public deep link into the Lead Connector app exists, so we open the contact there (spec fallback)
// and copy the number; calling from this phone stays available.
function callChoice(k, evId) {
  var c = C[k];
  sheet('<h2>Call ' + esc(c.person) + '</h2><div class="sub">' + esc(c.company) + ' · ' + esc(c.phone || 'no phone in CRM') + '</div>' +
    '<a class="btn wide" style="margin-top:14px;text-decoration:none" href="' + esc(c.url) + '" target="_blank" rel="noopener" data-act="lc" data-c="' + k + '">' + ICON.phone + 'Open in Lead Connector</a>' +
    '<p class="sub" style="margin:6px 2px 12px">Work number, recorded, summary lands in the CRM. The number is copied; tap Call there.</p>' +
    (c.phone ? '<button class="btn ghost wide" data-act="call" data-direct="1" data-c="' + k + '"' + (evId ? ' data-id="' + evId + '"' : '') + '>Call from this phone</button>' +
    '<p class="sub" style="margin:6px 2px 0">Personal number, not recorded: you add the outcome yourself.</p>' : ''));
}
function contactSheet(k, ev) {
  var c = C[k];
  var hist = (S.hist[k] || []).concat(c.history);
  var prom = S.promises.filter(function (p) { return p.c === k && !p.done; });
  var actions = '<div class="row" style="margin:12px 0">' +
    '<button class="btn" style="flex:1" data-act="call" data-c="' + k + '"' + (ev ? ' data-id="' + ev.id + '"' : '') + '>' + ICON.phone + 'Call</button>' +
    '<button class="btn ghost" style="flex:1" data-act="thread" data-c="' + k + '">SMS</button>' +
    (ev && ev.type === 'meet' && /^https:\/\/[^\s/]+\/[\w-]{3,}/.test(c.meet || ev.s || '') ? '<a class="btn ghost" style="flex:1;text-decoration:none" href="' + esc(c.meet || ev.s) + '" target="_blank" rel="noopener">Meet</a>' : '') + '</div>';
  sheet('<h2>' + esc(c.company) + '</h2><div class="sub">' + (c.points ? plural(c.points, 'location', 'locations', 'locations') + ' · ' : '') + esc(c.phone || 'no phone in CRM') +
    (c.url ? ' · <a href="' + esc(c.url) + '" target="_blank" rel="noopener">Open in CRM</a>' : '') + '</div>' + actions +
    (ev && !S.done[ev.id] ? '<button class="btn ok wide" style="margin-bottom:12px" data-act="markdone" data-id="' + ev.id + '">Mark "' + esc(ev.k) + '" as done</button>' : '') +
    '<div class="card"><div class="ai">Last conversation</div><div style="margin-top:4px">' + esc(lastOf(k)) + '</div></div>' +
    '<div class="card"><dl class="kv"><dt>Contact</dt><dd>' + esc(c.person) + (c.role ? ', ' + esc(c.role) : '') + '</dd>' +
    [['Decides', c.decides], ['Prefers', c.prefers], ['Goals', c.goals], ['Problems', c.problems], ['Upsell', c.opps]].filter(function (x) { return x[1]; }).map(function (x) { return '<dt>' + x[0] + '</dt><dd>' + esc(x[1]) + '</dd>'; }).join('') +
    '</dl></div>' + (!c.locations.length ? '' :
    '<h3>Google locations</h3><div class="card">' + c.locations.map(function (l) {
      return '<div class="row" style="padding:3px 0"><div class="grow">' + esc(l[0]) + '</div><span class="tag ' + (l[1] < 4.3 ? 'red' : 'green') + '">★ ' + l[1].toFixed(1) + '</span><span class="sub" style="width:84px;text-align:right">' + l[2] + ' reviews</span></div>';
    }).join('') + '</div>') +
    (prom.length ? '<h3>Commitments</h3>' + prom.map(function (p) { return '<div class="card"><div class="ttl">' + esc(p.text) + '</div><div class="sub">' + esc(p.due) + ' · ' + esc(p.owner) + '</div></div>'; }).join('') : '') +
    (hist.length ? '<h3>History</h3>' : '') + '<div class="hist">' + hist.map(function (h) { return '<div><small>' + esc(h[0]) + ' · ' + esc(h[1]) + '</small>' + esc(h[2]) + '</div>'; }).join('') + '</div>');
}

function threadSheet(k, loaded) {
  var c = C[k];
  if (C[k].live && S.srv && !loaded) {
    var key = 'thread:' + k;
    sheet('<h2>' + esc(c.company) + '</h2><div class="sub">Loading messages…</div>', key);
    srv('/api/sms/' + k).then(function (r) {
      if (!isOpen(key)) return;
      var t = S.sms[k] = S.sms[k] || { live: true, unread: 0, msgs: [], drafts: [], di: 0 };
      t.msgs = r.messages.map(function (m) { return [m.direction === 'outbound' ? 'out' : 'in', m.body, when(m.ts)]; });
      t.readTs = Date.now(); t.drafts = []; t.di = 0; t.loading = !c.stopped;
      threadSheet(k, true);
      if (c.stopped) return;
      // the AI draft takes a few seconds: show the thread first, fill the draft when it is ready
      var done = function () {
        t.loading = false; save();
        if (!isOpen(key)) return;
        var box = $('#draft'); if (!box) return;
        box.placeholder = 'Write a message';
        if (!box.value.trim() && t.drafts.length) box.value = t.drafts[0];
        var rb = document.querySelector('[data-act=redraft]'); if (rb) rb.disabled = t.drafts.length < 2;
      };
      srv('/api/sms/' + k + '/drafts').then(function (dr) { t.drafts = dr.drafts || []; done(); }).catch(done);
    }).catch(function (e) { toast('SMS: ' + e.message); if (isOpen(key)) closeSheet(); });
    return;
  }
  var t = S.sms[k] || (S.sms[k] = { unread: 0, msgs: [], drafts: ['Hi ' + c.person.split(' ')[0] + ", it's Justin from Apex. Do you have a minute for a call today? — Justin, Apex"] });
  t.unread = 0; t.di = t.di || 0; save(); render();
  var body;
  if (c.stopped) {
    body = '<div class="card" style="border-color:#F1C3BA;background:#FDF3F1"><div class="ttl" style="color:var(--red)">Client opted out (STOP)</div><div class="sub">SMS is blocked and all scheduled messages were canceled automatically. You can only call.</div></div>';
  } else {
    body = '<div class="field"><label><span class="ai">✦ Draft · based on full client history</span></label><textarea id="draft" rows="4" placeholder="' + (t.loading ? '✦ Writing a draft…' : 'Write a message') + '">' + esc(t.loading || !t.drafts.length ? '' : t.drafts[t.di % t.drafts.length] || '') + '</textarea></div>' +
      '<div class="row"><button class="btn ghost" style="flex:1" data-act="redraft" data-c="' + k + '"' + (t.drafts.length < 2 ? ' disabled' : '') + '>Another option</button>' +
      '<button class="btn" style="flex:1" data-act="send" data-c="' + k + '">Send</button></div>' +
      '<p class="sub" style="margin-top:10px">Sent only when you tap Send. Goes through GHL from the Apex work number. STOP replies are handled automatically.</p>';
  }
  sheet('<h2>' + esc(c.company) + '</h2><div class="sub">' + esc(c.person) + ' · ' + esc(c.phone) + '</div>' +
    '<div class="bubbles">' + t.msgs.map(function (m) { return '<div class="bub ' + m[0] + '">' + esc(m[1]) + '<small>' + esc(m[2]) + '</small></div>'; }).join('') + '</div>' + body, 'thread:' + k);
}

function profileSheet() {
  sheet('<h2>' + esc(S.user.name) + '</h2><div class="sub">' + esc(S.user.email) + '</div>' +
    '<div class="card" style="margin-top:12px"><dl class="kv"><dt>Calendars</dt><dd>Google (work), GHL, personal (busy only)</dd><dt>Number</dt><dd>+1 (312) 555-0100 · SHAKEN/STIR ✓ · A2P ✓</dd><dt>Calls</dt><dd>via Lead Connector (GHL)</dd></dl></div>' +
    pushCard() + srvCard() +
    (S.srv && S.srv.last ? '<p class="sub">Live data from the CRM (GHL). Safe mode and the A2P status are shown above.</p>' : '<p class="sub">This is a demo: data is fictional; SMS and summaries are simulated. Changes are stored on this device only.</p>') + '<p class="small" style="color:var(--mute)!important">' + VERSION + ' · ' + viewportInfo() + '</p>' +
    '<button class="btn ghost wide" data-act="reset" style="margin-bottom:8px">Reset demo data</button>' +
    '<button class="btn ghost wide" data-act="logout">Sign out</button>');
  $('#sheet').dataset.kind = 'profile';
}

// ---------- real call through the phone (tel:) ----------
// Production: call via Lead Connector / GHL from the Apex work number, with recording.
// Now: the iPhone dials from its SIM, the call shows up in Recents; duration = time spent outside the app.
var pending = null;
function startCall(k, evId, ph) {
  closeSheet(); hidePush();
  var phone = k ? C[k].phone : ph;
  var digits = String(phone || '').replace(/[^\d+]/g, '');
  if (digits.replace(/\D/g, '').length < 7) return toast('Invalid number');
  if (!k) k = findContact(phone);
  if (srvSafeBlocks(k) && !confirm('Safe mode is on: only the test contact should be called. Call anyway?')) return;
  pending = { k: k, evId: evId || null, ph: phone, t0: Date.now(), left: false };
  sessionStorage.setItem('pendingCall', JSON.stringify(pending));
  (window.__dialHook || function (u) { location.href = u; })('tel:' + digits); // hook for automated tests only
  // If the iOS "Call?" prompt was canceled, the app never went to background: no call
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
  if (S.srv) srv('/api/calls', { contactId: p.k || null, phone: p.ph, sec: sec, direction: 'outbound' }).then(function (r) {
    S.calls.forEach(function (y) { if (y.id === cid) y.srvId = r.id; }); save();
  }).catch(function () {});
  render();
  if (p.k) outcomeSheet(p.k, p.evId, sec < 15, cid, sec); else toast('Call logged · ≈ ' + dur(sec));
});

function outcomeSheet(k, evId, noAnswer, cid, sec) {
  var c = C[k];
  var sm = noAnswer ? { text: '', outcome: 'No answer', next: 'Call back', date: 'today, in 2 hours', tasks: [['Call back ' + c.person, 'Justin']] }
    : { text: '', outcome: 'Agreed', next: '', date: '', tasks: [] };
  var steps = [['Call from phone · ≈ ' + dur(sec || 0) + '. No recording, add notes manually', 1]];
  noAnswer = true; // no recording, so no AI summary
  sheet('<h2>Call summary</h2><div class="sub">' + esc(c.company) + ' · ' + esc(c.person) + '</div><div class="steps2" id="osteps">' +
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
  var outs = ['Agreed', 'Call back', 'Declined', 'No answer'];
  f.innerHTML = (noAnswer ? '<div class="field"><label>Notes</label><textarea id="onote" rows="3" placeholder="What did you agree on?"></textarea></div>' :
    '<div class="card"><div class="ai">✦ Summary · goes to the CRM record</div><div style="margin-top:4px">' + esc(sm.text) + '</div></div>') +
    '<h3>Outcome</h3><div class="chips" id="ochips">' + outs.map(function (o) { return '<button data-act="chip" data-v="' + o + '" class="' + (o === sm.outcome ? 'on' : '') + '">' + o + '</button>'; }).join('') + '</div>' +
    '<h3>Next step</h3><div class="field"><label>What</label><input id="onext" value="' + esc(sm.next) + '"></div><div class="field"><label>When</label><input id="odate" value="' + esc(sm.date) + '"></div>' +
    (sm.tasks.length ? '<h3>CRM tasks</h3>' : '') + sm.tasks.map(function (t) { return '<div class="card row"><div class="grow">' + esc(t[0]) + '</div><span class="tag ' + (t[1] === 'Justin' ? 'orange' : 'blue') + '">' + esc(t[1]) + '</span></div>'; }).join('') +
    '<button class="btn ok wide" style="margin-top:12px" data-act="confirm">Save</button>';
  f._ctx = { k: k, evId: evId, sm: sm, cid: cid };
}

function confirmOutcome() {
  var f = $('#oform'), x = f._ctx, c = C[x.k];
  var out = (document.querySelector('#ochips .on') || {}).dataset; out = out ? out.v : x.sm.outcome;
  var next = $('#onext').value.trim(), date = $('#odate').value.trim(), note = $('#onote') ? $('#onote').value.trim() : '';
  if (next && !x.sm.tasks.length) x.sm.tasks = [[next, 'Justin']];
  if (note) x.sm.text = note;
  S.calls.forEach(function (y) { if (y.id === x.cid) { y.sum = note || null; if (out === 'No answer') y.noanswer = true; } });
  if (x.evId) S.done[x.evId] = true;
  var sc = S.calls.filter(function (y) { return y.id === x.cid; })[0];
  if (S.srv && sc) (sc.srvId ? Promise.resolve({ id: sc.srvId }) : srv('/api/calls', { contactId: x.k, phone: c.phone, sec: sc.dur || 0 }))
    .then(function (r) { return srv('/api/calls/' + r.id + '/confirm', { summary: out + (note ? '. ' + note : ''), note: note, nextStep: next, due: date }); })
    .then(function () { toast('Saved to the CRM'); srvSync(); }).catch(function (e) { toast('CRM: ' + e.message); });
  S.promises.forEach(function (p) { if (p.c === x.k && p.owner === 'Justin' && /call|approve/i.test(p.text)) p.done = true; });
  x.sm.tasks.forEach(function (t) { S.promises.unshift({ id: 'n' + (S.seq++), c: x.k, text: t[0], due: date, owner: t[1], done: false }); });
  (S.hist[x.k] = S.hist[x.k] || []).unshift(['today ' + nowHM(), 'Call', out + (x.sm.text ? '. ' + x.sm.text : '') + (next ? ' Next: ' + next + (date ? ', ' + date : '') + '.' : '')]);
  (S.last = S.last || {})[x.k] = x.sm.text || (out + ' · ' + nowHM() + '.');
  save(); closeSheet(); render(); scheduleDay().catch(function () {});
  toast(x.sm.tasks.length ? 'Saved · ' + plural(x.sm.tasks.length, 'task created', 'tasks created', 'tasks created') : 'Saved to log');
}

// ---------- in-app reminder banner (mock; production uses Web Push from the server) ----------
var pushT = null;
function schedulePush(ms) {
  clearTimeout(pushT);
  pushT = setTimeout(function () {
    var e = DEMO.events.filter(function (e) { return e.type === 'promised' && !S.done[e.id]; })[0];
    // demo only: with the server, reminders come as real Web Push at the right time
    if (!e || S.srv || $('#call') || $('#sheet')) return;
    var c = C[e.c];
    hidePush();
    var el = document.createElement('div'); el.className = 'push'; el.id = 'push';
    el.innerHTML = '<div class="push-h"><span class="a">A</span>APEX · TIME TO CALL<span class="t">now</span></div>' +
      '<b>' + esc(c.company) + (c.points ? ' · ' + plural(c.points, 'location', 'locations', 'locations') : '') + '</b><p>Promised a callback at ' + e.time + '. Last time: ' + esc(lastOf(e.c)) + '</p>' +
      '<div class="acts"><button class="btn" data-act="call" data-c="' + e.c + '" data-id="' + e.id + '">Call</button><button class="btn ghost" data-act="snooze">In 15 min</button></div>';
    document.body.appendChild(el);
  }, ms);
}
function hidePush() { var p = $('#push'); if (p) p.remove(); }

function toast(t) {
  var old = $('.toast'); if (old) old.remove();
  var el = document.createElement('div'); el.className = 'toast'; el.textContent = t; document.body.appendChild(el);
  setTimeout(function () { el.remove(); }, 2600);
}

// ---------- handlers ----------
document.addEventListener('click', function (ev) {
  var b = ev.target.closest('[data-act]'); if (!b) return;
  var d = b.dataset, a = d.act;
  if (a === 'login') { S.user = DEMO.user; save(); start(); }
  else if (a === 'tab') { S.tab = d.v; save(); render(); }
  else if (a === 'mode') { S.mode = d.v; save(); render(); }
  else if (a === 'close') closeSheet();
  else if (a === 'contact') contactSheet(d.c);
  else if (a === 'event') {
    var e = DEMO.events.filter(function (x) { return x.id === d.id; })[0];
    if (e.type === 'sms') threadSheet(e.c); else contactSheet(e.c, e);
  }
  else if (a === 'markdone') { S.done[d.id] = true; save(); closeSheet(); render(); toast('Marked done'); scheduleDay().catch(function () {}); }
  else if (a === 'call' && d.c && C[d.c] && C[d.c].url && !d.direct) callChoice(d.c, d.id);
  else if (a === 'call') startCall(d.c || null, d.id, d.ph);
  else if (a === 'lc') {
    var ph = C[d.c].phone || '', said = function (ok) { toast(ok ? 'Number copied · tap Call in Lead Connector' : 'Call ' + ph + ' in Lead Connector'); };
    if (navigator.clipboard && ph) navigator.clipboard.writeText(ph).then(function () { said(true); }, function () { said(false); }); else said(false);
  }
  else if (a === 'dial') startCall(null, null, $('#dialnum').value);
  else if (a === 'cf') { S.cf = d.v; save(); render(); }
  else if (a === 'callinfo') callInfoSheet(d.id);
  else if (a === 'review-ok') reviewConfirm(d.id);
  else if (a === 'chip') { document.querySelectorAll('#ochips button').forEach(function (x) { x.classList.toggle('on', x === b); }); }
  else if (a === 'voice' && (window.SpeechRecognition || window.webkitSpeechRecognition)) {
    var R = window.SpeechRecognition || window.webkitSpeechRecognition, rec = new R();
    rec.lang = 'en-US'; rec.interimResults = false; rec.maxAlternatives = 1;
    b.textContent = '● Listening…'; b.disabled = true;
    rec.onresult = function (r) {
      var said = r.results[0][0].transcript, n = $('#onote');
      if (n) n.value = (n.value ? n.value + ' ' : '') + said;
      toast('"' + said + '" → added to the note');
    };
    rec.onerror = function (e) { toast('Voice: ' + (e.error || 'not available')); };
    rec.onend = function () { b.textContent = '🎙 Fix by voice'; b.disabled = false; };
    try { rec.start(); } catch (e) { rec.onend(); toast('Voice is not available here'); }
  }
  else if (a === 'voice') { toast("Voice input isn't available here: type the correction"); var nb = $('#onote'); if (nb) nb.focus(); }
  else if (a === 'confirm') confirmOutcome();
  else if (a === 'toggle') {
    S.promises.forEach(function (p) {
      if (p.id !== d.id) return;
      p.done = !p.done;
      if (p.srv && S.srv) srv('/api/tasks/' + p.c + '/' + p.id + '/done', { done: p.done }).then(function () { toast(p.done ? 'Done · marked in the CRM' : 'Reopened in the CRM'); })
        .catch(function (e) { p.done = !p.done; save(); render(); toast('CRM: ' + e.message); });
    });
    save(); render();
  }
  else if (a === 'thread') threadSheet(d.c);
  else if (a === 'redraft') { var t = S.sms[d.c]; t.di = (t.di + 1) % t.drafts.length; $('#draft').value = t.drafts[t.di]; }
  else if (a === 'send' && S.srv) {
    var sk = d.c, st = $('#draft').value.trim(); if (!st || b.disabled) return;
    b.disabled = true; b.textContent = 'Sending…';
    srv('/api/sms/' + sk, { message: st }).then(function () {
      var th = S.sms[sk]; if (th) { th.msgs.push(['out', st, nowHM()]); th.drafts = []; th.loading = false; th.unread = 0; }
      DEMO.events.forEach(function (x) { if (x.c === sk && x.type === 'sms') S.done[x.id] = true; });
      save(); if (isOpen('thread:' + sk)) threadSheet(sk, true); render(); toast('Sent via GHL from the work number');
    }).catch(function (e) { toast(e.message); b.disabled = false; b.textContent = 'Send'; });
  }
  else if (a === 'send') {
    var txt = $('#draft').value.trim(); if (!txt) return;
    var th = S.sms[d.c]; th.msgs.push(['out', txt, nowHM()]); th.drafts = [];
    DEMO.events.forEach(function (x) { if (x.c === d.c && x.type === 'sms') S.done[x.id] = true; });
    save(); threadSheet(d.c); toast('Sent via GHL from the work number');
  }
  else if (a === 'snooze') {
    hidePush(); var t15 = new Date(Date.now() + 15 * 60000), hm = pad(t15.getHours()) + ':' + pad(t15.getMinutes());
    var pe = DEMO.events.filter(function (x) { return x.type === 'promised' && !S.done[x.id]; })[0];
    if (S.pushSub && pe) { pushLater(900, 'Apex · time to call', C[pe.c].company + ' · ' + pe.k + ' (snoozed)', './#ev=' + pe.id, pe.id + '-snooze'); toast("I'll remind you at " + hm + ' with a push notification'); }
    else { toast("I'll remind you at " + hm + ' (in the demo: 20 sec)'); schedulePush(20000); }
  }
  else if (a === 'profile') profileSheet();
  else if (a === 'push-on') enablePush();
  else if (a === 'push-off') disablePush();
  else if (a === 'push-test') testPush();
  else if (a === 'srv-on') srvConnect();
  else if (a === 'srv-off') srvDisconnect();
  else if (a === 'srv-sync') srvSync(true);
  else if (a === 'reset') { var u = S.user; S = fresh(); S.user = u; save(); closeSheet(); render(); toast('Demo data reset'); schedulePush(1500); }
  else if (a === 'logout') { if (S.pushSub) disablePush(); S.user = null; save(); closeSheet(); hidePush(); renderLogin(); }
});

boot();
})();
