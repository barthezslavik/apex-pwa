// Web Push для Apex · Мост. Используется server.mjs на VPS; default-экспорт годится и как Cloudflare Worker.
// Хранит подписки и запланированные уведомления в KV, раз в минуту (cron) отправляет наступившие.
// Web Push: шифрование aes128gcm (RFC 8291) и VAPID (RFC 8292) на WebCrypto, без зависимостей.

const ALLOWED_ORIGINS = ['https://barthezslavik.github.io', 'http://localhost:8766'];
const MAX_DELAY = 24 * 3600; // сек

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Vary': 'Origin',
    };
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
    const { pathname } = new URL(req.url);

    try {
      if (req.method === 'GET' && pathname === '/vapid') return json({ key: env.VAPID_PUBLIC });

      if (req.method === 'POST' && pathname === '/schedule') {
        // {sub, items:[{delay, title, body, url, tag}], replace?: true}
        const { sub, items, replace } = await req.json();
        checkSub(sub);
        const sid = await subId(sub);
        if (replace) await clearJobs(env, sid);
        const now = Date.now();
        let n = 0;
        for (const it of (items || []).slice(0, 30)) {
          const delay = Math.max(0, Math.min(MAX_DELAY, Number(it.delay) || 0));
          const msg = { title: String(it.title || 'Apex').slice(0, 120), body: String(it.body || '').slice(0, 400), url: String(it.url || './').slice(0, 200), tag: String(it.tag || '').slice(0, 60) };
          if (delay < 5) { await sendPush(env, sub, msg); n++; continue; }
          const due = now + delay * 1000;
          await env.JOBS.put('job:' + String(due).padStart(15, '0') + ':' + sid + ':' + crypto.randomUUID().slice(0, 8),
            JSON.stringify({ sub, msg }), { expirationTtl: MAX_DELAY + 3600 });
          n++;
        }
        return json({ ok: true, scheduled: n });
      }

      if (req.method === 'POST' && pathname === '/cancel') {
        const { sub } = await req.json();
        checkSub(sub);
        await clearJobs(env, await subId(sub));
        return json({ ok: true });
      }
      return json({ error: 'not found' }, 404);
    } catch (e) {
      return json({ error: String(e.message || e) }, e.status || 500);
    }
  },

  async scheduled(_event, env) {
    const now = Date.now();
    let cursor;
    do {
      const page = await env.JOBS.list({ prefix: 'job:', cursor });
      for (const k of page.keys) {
        const due = Number(k.name.split(':')[1]);
        if (due > now) return; // ключи отсортированы по времени
        const job = await env.JOBS.get(k.name, 'json');
        await env.JOBS.delete(k.name);
        if (job) await sendPush(env, job.sub, job.msg).catch(e => console.log('push failed', e.message));
      }
      cursor = page.list_complete ? null : page.cursor;
    } while (cursor);
  },
};

function checkSub(sub) {
  const ok = sub && typeof sub.endpoint === 'string' && sub.keys && sub.keys.p256dh && sub.keys.auth;
  if (!ok) throw Object.assign(new Error('bad subscription'), { status: 400 });
  const host = new URL(sub.endpoint).hostname;
  // только известные push-сервисы, чтобы воркер не стал прокси на произвольные адреса
  if (!/(^|\.)(push\.apple\.com|googleapis\.com|mozilla\.com|notify\.windows\.com|mozaws\.net)$/.test(host))
    throw Object.assign(new Error('unknown push service'), { status: 400 });
}
async function subId(sub) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sub.endpoint));
  return b64u(new Uint8Array(h)).slice(0, 16);
}
async function clearJobs(env, sid) {
  let cursor;
  do {
    const page = await env.JOBS.list({ prefix: 'job:', cursor });
    await Promise.all(page.keys.filter(k => k.name.split(':')[2] === sid).map(k => env.JOBS.delete(k.name)));
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
}

// ---------- Web Push ----------
export async function sendPush(env, sub, msg) {
  const body = await encrypt(new TextEncoder().encode(JSON.stringify(msg)), b64uDec(sub.keys.p256dh), b64uDec(sub.keys.auth));
  const aud = new URL(sub.endpoint).origin;
  const jwt = await vapidJwt(env, aud);
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      'TTL': '3600',
      'Urgency': 'high',
      'Authorization': 'vapid t=' + jwt + ', k=' + env.VAPID_PUBLIC,
    },
    body,
  });
  if (!res.ok) throw new Error('push ' + res.status + ' ' + (await res.text()).slice(0, 200));
}

async function vapidJwt(env, aud) {
  const pub = b64uDec(env.VAPID_PUBLIC);
  const key = await crypto.subtle.importKey('jwk', {
    kty: 'EC', crv: 'P-256', d: env.VAPID_PRIVATE, x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), ext: true,
  }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const enc = o => b64u(new TextEncoder().encode(JSON.stringify(o)));
  const unsigned = enc({ typ: 'JWT', alg: 'ES256' }) + '.' + enc({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.VAPID_SUBJECT });
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(unsigned));
  return unsigned + '.' + b64u(new Uint8Array(sig));
}

// RFC 8291: aes128gcm, одна запись
export async function encrypt(plain, uaPublic, authSecret) {
  const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, eph.privateKey, 256));
  const te = new TextEncoder();
  const ikm = await hkdf(authSecret, shared, concat(te.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, concat(plain, new Uint8Array([2]))));
  const header = new Uint8Array(16 + 4 + 1 + 65);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = 65;
  header.set(asPublic, 21);
  return concat(header, ct);
}
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}
function concat(...a) { const out = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let o = 0; for (const x of a) { out.set(x, o); o += x.length; } return out; }
function b64u(u8) { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function b64uDec(s) { s = s.replace(/-/g, '+').replace(/_/g, '/'); const bin = atob(s + '==='.slice((s.length + 3) % 4)); return Uint8Array.from(bin, c => c.charCodeAt(0)); }
