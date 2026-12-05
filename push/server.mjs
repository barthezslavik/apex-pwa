// Push server for the VPS (Node 20+). Same API as worker.js, no dependencies.
// Keeps the queue in jobs.json and checks it every 15 seconds. Listens on 127.0.0.1; exposed via the reverse proxy (HTTPS).
import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { sendPush } from './worker.js';

const PORT = Number(process.env.PORT || 8790);
const DB = process.env.DB || new URL('./jobs.json', import.meta.url).pathname;
const env = { VAPID_PUBLIC: process.env.VAPID_PUBLIC, VAPID_PRIVATE: process.env.VAPID_PRIVATE, VAPID_SUBJECT: process.env.VAPID_SUBJECT || 'https://barthezslavik.github.io/apex-pwa/' };
if (!env.VAPID_PUBLIC || !env.VAPID_PRIVATE) { console.error('VAPID_PUBLIC/VAPID_PRIVATE are not set'); process.exit(1); }
const ORIGINS = ['https://barthezslavik.github.io', 'http://localhost:8766'];
const MAX_DELAY = 24 * 3600;
const PUSH_HOSTS = /(^|\.)(push\.apple\.com|googleapis\.com|mozilla\.com|notify\.windows\.com|mozaws\.net)$/;

let jobs = [];
try { jobs = JSON.parse(fs.readFileSync(DB, 'utf8')); } catch {}
const persist = () => { fs.writeFileSync(DB + '.tmp', JSON.stringify(jobs)); fs.renameSync(DB + '.tmp', DB); };
const sid = sub => crypto.createHash('sha256').update(sub.endpoint).digest('base64url').slice(0, 16);

function checkSub(sub) {
  if (!(sub && typeof sub.endpoint === 'string' && sub.keys && sub.keys.p256dh && sub.keys.auth)) throw Object.assign(new Error('bad subscription'), { status: 400 });
  if (!PUSH_HOSTS.test(new URL(sub.endpoint).hostname)) throw Object.assign(new Error('unknown push service'), { status: 400 });
}
async function send(sub, msg) {
  try { await sendPush(env, sub, msg); }
  catch (e) {
    console.log('push failed', e.message);
    if (/push (404|410)/.test(e.message)) { const id = sid(sub); jobs = jobs.filter(j => j.sid !== id); persist(); } // subscription is gone
    throw e;
  }
}

async function handle(req, res) {
  const origin = req.headers.origin || '';
  const cors = { 'Access-Control-Allow-Origin': ORIGINS.includes(origin) ? origin : ORIGINS[0], 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Vary': 'Origin' };
  const json = (data, status = 200) => { res.writeHead(status, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  const path = new URL(req.url, 'http://x').pathname;
  try {
    if (req.method === 'GET' && path === '/vapid') return json({ key: env.VAPID_PUBLIC });
    if (req.method === 'GET' && path === '/health') return json({ ok: true, queued: jobs.length });
    if (req.method !== 'POST') return json({ error: 'not found' }, 404);
    let raw = ''; for await (const ch of req) { raw += ch; if (raw.length > 64000) return json({ error: 'too large' }, 413); }
    const body = JSON.parse(raw || '{}');
    checkSub(body.sub);
    const id = sid(body.sub);
    if (path === '/cancel') { jobs = jobs.filter(j => j.sid !== id); persist(); return json({ ok: true }); }
    if (path === '/schedule') {
      if (body.replace) jobs = jobs.filter(j => j.sid !== id);
      let n = 0;
      for (const it of (body.items || []).slice(0, 30)) {
        const delay = Math.max(0, Math.min(MAX_DELAY, Number(it.delay) || 0));
        const msg = { title: String(it.title || 'Apex').slice(0, 120), body: String(it.body || '').slice(0, 400), url: String(it.url || './').slice(0, 200), tag: String(it.tag || '').slice(0, 60) };
        if (delay < 5) await send(body.sub, msg); else jobs.push({ due: Date.now() + delay * 1000, sid: id, sub: body.sub, msg });
        n++;
      }
      if (jobs.filter(j => j.sid === id).length > 100) throw Object.assign(new Error('too many jobs'), { status: 429 });
      persist();
      return json({ ok: true, scheduled: n });
    }
    return json({ error: 'not found' }, 404);
  } catch (e) { return json({ error: String(e.message || e) }, e.status || 500); }
}

setInterval(async () => {
  const now = Date.now(), due = jobs.filter(j => j.due <= now);
  if (!due.length) return;
  jobs = jobs.filter(j => j.due > now); persist();
  for (const j of due) await send(j.sub, j.msg).catch(() => {});
}, 15000);

http.createServer(handle).listen(PORT, '127.0.0.1', () => console.log('apex-push on 127.0.0.1:' + PORT));
