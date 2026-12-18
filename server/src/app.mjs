// HTTP API. Bearer-token auth (the app lives on github.io, so no cross-site cookies).
import http from 'node:http';
import { makeAuth } from './auth.mjs';
import { makeGhl } from './ghl.mjs';
import { makeAi } from './ai.mjs';
import { makeCalendar } from './gcal.mjs';
import { makeService } from './service.mjs';
import { makeWebhookHandler } from './webhooks.mjs';
import { recordOptOut, GuardError } from './guard.mjs';
import { journal } from './db.mjs';

const ALLOWED_PUSH = /^https:\/\/([a-z0-9-]+\.)*(push\.apple\.com|googleapis\.com|mozilla\.com|notify\.windows\.com|mozaws\.net)\//;

export function makeApp({ db, cfg, deps = {} }) {
  const auth = deps.auth || makeAuth(db, cfg);
  const ghl = deps.ghl || makeGhl(cfg.ghl);
  const ai = deps.ai || makeAi(cfg.ai);
  const cal = deps.cal || makeCalendar(cfg, { getAccessToken: u => auth.googleAccessToken(u), ghl });
  const svc = makeService({ db, cfg, ghl, ai, cal, auth });
  const webhook = makeWebhookHandler({ db, cfg, svc, recordOptOut });

  const routes = [];
  const on = (method, pattern, handler, { open = false } = {}) => {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '$');
    routes.push({ method, re, keys, handler, open });
  };

  on('GET', '/health', () => ({ ok: true, mock: { ghl: ghl.mock, ai: ai.mock, calendar: cal.mock }, safeMode: cfg.safeMode, sms: cfg.smsEnabled }), { open: true });
  on('GET', '/api/health', () => ({ ok: true, mock: { ghl: ghl.mock, ai: ai.mock, calendar: cal.mock }, safeMode: cfg.safeMode, sms: cfg.smsEnabled, devLogin: Boolean(cfg.auth.devLogin && ghl.mock), google: Boolean(cfg.auth.googleClientId) }), { open: true });
  on('GET', '/auth/google', ({ url }) => cfg.auth.googleClientId ? ({ redirect: auth.startUrl(url.searchParams.get('return') || cfg.appUrl) }) : { status: 503, json: { error: 'Google sign-in is not configured yet; ask the admin for a sign-in link' } }, { open: true });
  on('GET', '/auth/google/callback', async ({ url }) => {
    const { token, returnTo } = await auth.callback({ code: url.searchParams.get('code'), state: url.searchParams.get('state') });
    const to = new URL(returnTo && cfg.appOrigins.some(o => returnTo.startsWith(o)) ? returnTo : cfg.appUrl);
    to.hash = 'token=' + token; // the app reads it once and stores it, then clears the hash
    return { redirect: to.toString() };
  }, { open: true });
  on('GET', '/auth/link', ({ url }) => {
    const to = new URL(cfg.appUrl); to.hash = 'token=' + auth.useLink(url.searchParams.get('code'));
    return { redirect: to.toString() };
  }, { open: true });
  on('POST', '/auth/dev', ({ body }) => ({ token: auth.devLogin(body?.email) }), { open: true });
  on('POST', '/webhooks/ghl', async ({ raw, req }) => { const r = await webhook(raw, req.headers); return { status: r.status, json: r.body }; }, { open: true });

  // Test CRM only: what the stories check after an action (tasks, notes, sent SMS). Never there with a real GHL.
  if (ghl.mock && ghl.state) on('GET', '/api/qa/crm', () => ({ tasks: ghl.state.tasks, notes: ghl.state.notes, sent: ghl.state.sent, conversations: ghl.state.conversations.map(c => ({ contactId: c.contactId, unread: c.unreadCount })) }), { open: true });
  on('GET', '/api/me', ({ user }) => ({ name: user.name, email: user.email, role: user.role }));
  on('POST', '/api/logout', ({ req }) => { auth.logout(req); return { ok: true }; });
  on('GET', '/api/day', ({ user }) => svc.day(user));
  on('POST', '/api/day/plan', async ({ user }) => ({ reminders: await svc.planDay(user) }));
  on('GET', '/api/contacts', async ({ url }) => ghl.searchContacts(url.searchParams.get('q') || ''));
  on('GET', '/api/contacts/:id', async ({ params }) => svc.contact(params.id));

  on('POST', '/api/calls', async ({ user, body }) => ({ id: await svc.logAppCall(user, body || {}) }));
  on('POST', '/api/calls/:id/confirm', async ({ user, params, body }) => svc.confirmCall(user, params.id, body || {}));
  on('POST', '/api/tasks/:contactId/:taskId/done', async ({ user, params, body }) => {
    await ghl.setTaskDone(params.contactId, params.taskId, body?.done !== false);
    journal(db, 'task.done', { contactId: params.contactId, userId: user.id, taskId: params.taskId });
    svc.planDay(user).catch(() => {});
    return { ok: true };
  });

  on('GET', '/api/sms/:contactId', async ({ params }) => ({ messages: await svc.thread(params.contactId) }));
  on('GET', '/api/sms/:contactId/drafts', async ({ params }) => ({ drafts: await svc.drafts(params.contactId) }));
  on('POST', '/api/sms/:contactId', async ({ user, params, body }) => svc.sendSms(user, params.contactId, body?.message));
  on('POST', '/api/sms/:contactId/schedule', ({ user, params, body }) => ({ id: svc.scheduleSms(user, params.contactId, body?.message, Number(body?.due)) }));

  on('POST', '/api/push/subscribe', ({ user, body }) => {
    const sub = body?.sub;
    if (!sub?.endpoint || !ALLOWED_PUSH.test(sub.endpoint) || !sub.keys?.p256dh || !sub.keys?.auth) return { status: 400, json: { error: 'bad subscription' } };
    db.prepare('INSERT OR REPLACE INTO push_subs (endpoint, user_id, sub, ts) VALUES (?, ?, ?, ?)').run(sub.endpoint, user.id, JSON.stringify(sub), Date.now());
    svc.planDay(user).catch(() => {});
    return { ok: true };
  });
  on('POST', '/api/push/test', async ({ user }) => ({ sent: await svc.pushTo(user.id, { title: 'Apex Bridge', body: 'Test notification from the server', url: './', tag: 'test' }) }));

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const origin = req.headers.origin;
    if (origin && cfg.appOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    }
    if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
    const send = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    try {
      const route = routes.find(r => r.method === req.method && r.re.test(url.pathname));
      if (!route) return send(404, { error: 'not found' });
      const m = url.pathname.match(route.re);
      const params = Object.fromEntries(route.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      let raw = '';
      if (req.method === 'POST') {
        for await (const chunk of req) { raw += chunk; if (raw.length > 1e6) return send(413, { error: 'too large' }); }
      }
      let body = null;
      if (raw && !route.re.source.includes('webhooks')) { try { body = JSON.parse(raw); } catch { return send(400, { error: 'bad json' }); } }
      const user = auth.userFromRequest(req);
      if (!route.open && !user) return send(401, { error: 'sign in required' });
      const out = await route.handler({ req, url, params, body, raw, user });
      if (out && out.redirect) { res.writeHead(302, { Location: out.redirect }).end(); return; }
      if (out && out.status) return send(out.status, out.json);
      send(200, out ?? {});
    } catch (e) {
      const status = e instanceof GuardError ? 403 : e.status || 500;
      if (status >= 500) console.error(e);
      send(status, { error: e.message, code: e.code });
    }
  }

  // Background jobs: transcripts arrive minutes after the call, so summaries retry with backoff.
  async function tick(now = Date.now()) {
    const jobs = db.prepare("SELECT * FROM jobs WHERE status = 'pending' AND run_at <= ? ORDER BY run_at LIMIT 20").all(now);
    for (const j of jobs) {
      const p = JSON.parse(j.payload);
      let r;
      try {
        if (j.kind === 'summarize') r = await svc.summarize(p.callId);
        else if (j.kind === 'drafts') { await svc.drafts(p.contactId); r = 'done'; }
        else r = 'done';
      } catch (e) { r = 'retry'; db.prepare('UPDATE jobs SET error = ? WHERE id = ?').run(e.message, j.id); }
      if (r === 'retry' && j.attempts >= (cfg.jobs?.maxAttempts ?? 8) && j.kind === 'summarize') {
        db.prepare("UPDATE calls SET status = 'no_recording', processed_at = ? WHERE id = ? AND processed_at IS NULL").run(now, p.callId);
        journal(db, 'call.no_recording', { callId: p.callId });
      }
      if (r === 'retry' && j.attempts < (cfg.jobs?.maxAttempts ?? 8)) db.prepare('UPDATE jobs SET attempts = attempts + 1, run_at = ? WHERE id = ?').run(now + (cfg.jobs?.retryMs ?? 60e3) * 2 ** j.attempts, j.id);
      else db.prepare('UPDATE jobs SET status = ? WHERE id = ?').run(r === 'retry' ? 'failed' : 'done', j.id);
    }
    await svc.fireReminders(now);
    await svc.sendDueSms(now);
    return jobs.length;
  }

  return { handle, tick, svc, ghl, ai, auth, server: () => http.createServer(handle) };
}
