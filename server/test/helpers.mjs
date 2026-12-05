import { openDb } from '../src/db.mjs';
import { makeApp } from '../src/app.mjs';
import { makeMockGhl } from '../src/ghl.mjs';
import { makeAi } from '../src/ai.mjs';

export function testConfig(over = {}) {
  return {
    port: 0, host: '127.0.0.1', publicUrl: 'http://localhost', appUrl: 'https://app.test/', appOrigins: ['https://app.test'],
    safeMode: true, testContactName: 'Test Test', smsEnabled: true,
    auth: { googleClientId: 'cid', googleClientSecret: 's', domain: 'apexlocallabs.com', sessionDays: 30, devLogin: true },
    ghl: { webhookPublicKey: '' }, google: { extraCalendars: [] }, ai: {}, push: {}, tz: 'UTC',
    ...over,
  };
}

export function setup(over = {}, deps = {}) {
  const db = openDb(':memory:');
  const cfg = testConfig(over);
  const ghl = deps.ghl || makeMockGhl();
  const ai = deps.ai || makeAi({});
  const cal = deps.cal || { mock: true, async freeBusy() { return { busy: [], failed: [] }; } };
  const app = makeApp({ db, cfg, deps: { ghl, ai, cal, ...deps } });
  const token = app.auth.issueSession(app.auth.upsertUser('justin@apexlocallabs.com', 'Justin'));
  async function req(method, path, body, headers = {}) {
    const res = { status: 0, headers: {}, body: '' };
    const fake = {
      setHeader: (k, v) => { res.headers[k.toLowerCase()] = v; },
      writeHead(s, h) { res.status = s; Object.assign(res.headers, h || {}); return this; },
      end(b) { res.body = b || ''; },
    };
    const raw = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
    const r = {
      method, url: path, headers: { authorization: 'Bearer ' + token, ...headers },
      async *[Symbol.asyncIterator]() { if (raw) yield raw; },
    };
    await app.handle(r, fake);
    let json = null; try { json = JSON.parse(res.body); } catch {}
    return { status: res.status, json, headers: res.headers };
  }
  return { db, cfg, ghl, ai, app, token, req };
}
