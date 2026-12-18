#!/usr/bin/env node
// Films the user stories in qa/stories against a test world: the real server with a mock CRM (GHL) and a fresh
// database, the app served locally, and a headless Chrome. AI summaries and SMS drafts go through the local Codex
// runner when AI_RUNNER_URL/TOKEN are in server/.env (otherwise the server's mock AI).
// Usage: node qa/run.mjs [story-file-prefix ...]   e.g. node qa/run.mjs 04 06
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const QA = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(QA);
const PORTS = { app: 8867, api: 8891, cdp: 9351 };
const work = fs.mkdtempSync(path.join(process.env.QA_TMP_ROOT ?? os.tmpdir(), 'apex-qa-'));
const local = Object.fromEntries(fs.existsSync(path.join(ROOT, 'server/.env')) ? fs.readFileSync(path.join(ROOT, 'server/.env'), 'utf8').split('\n').map(l => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map(m => [m[1], m[2]]) : []);
// Etc/GMT+N is UTC-N: pick the zone where it's about 9:30 now
const n = new Date(); let off = Math.round(n.getUTCHours() + n.getUTCMinutes() / 60 - 9.5); if (off > 12) off -= 24; if (off < -14) off += 24;
const QA_TZ = off === 0 ? 'Etc/GMT' : 'Etc/GMT' + (off > 0 ? '+' : '-') + Math.abs(off);
const env = {
  TZ: QA_TZ, TZ_DEFAULT: QA_TZ, QA_TZ,
  ...process.env,
  PORT: String(PORTS.api), HOST: '127.0.0.1', PUBLIC_URL: 'http://localhost:' + PORTS.api,
  APP_URL: 'http://localhost:' + PORTS.app + '/', APP_ORIGINS: 'http://localhost:' + PORTS.app,
  DB_PATH: path.join(work, 'apex.db'), SAFE_MODE: '0', SMS_ENABLED: '1', QA_FAST: '1', DEV_LOGIN: '0',
  GHL_TOKEN: '', AI_PROVIDER: 'codex', AI_RUNNER_URL: local.AI_RUNNER_URL || '', AI_RUNNER_TOKEN: local.AI_RUNNER_TOKEN || '',
  QA_BASE_URL: 'http://localhost:' + PORTS.app + '/', QA_API: 'http://localhost:' + PORTS.api, QA_CDP: 'http://127.0.0.1:' + PORTS.cdp,
  QA_SHOTS: path.join(work, 'shots'), QA_VIDEOS: process.env.QA_VIDEOS ?? path.join(QA, 'videos'),
};
const kids = [];
const start = (cmd, args, opts = {}) => { const log = fs.openSync(path.join(work, path.basename(args.at(-1) || cmd) + '.log'), 'a'); const k = spawn(cmd, args, { env, stdio: ['ignore', log, log], ...opts }); kids.push(k); return k; };
const stop = () => { for (const k of kids) try { k.kill(); } catch {} };
process.on('exit', stop); process.on('SIGINT', () => process.exit(130));
const up = async (url, s = 30) => { for (let i = 0; i < s * 4; i++) { try { await fetch(url); return true; } catch {} await new Promise(r => setTimeout(r, 250)); } throw new Error('not up: ' + url); };

start(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.mjs'], { cwd: path.join(ROOT, 'server') });
start('python3', ['-m', 'http.server', String(PORTS.app), '--bind', '127.0.0.1', '--directory', ROOT]);
start('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--remote-debugging-port=' + PORTS.cdp, '--user-data-dir=' + path.join(work, 'chrome'), '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio', 'about:blank']);
await Promise.all([up(env.QA_API + '/health'), up(env.QA_BASE_URL), up(env.QA_CDP + '/json/version')]);
console.log('world up:', JSON.stringify(await (await fetch(env.QA_API + '/api/health')).json()), work);

const wanted = process.argv.slice(2);
const stories = fs.readdirSync(path.join(QA, 'stories')).filter(f => f.endsWith('.cjs')).sort().filter(f => !wanted.length || wanted.some(w => f.startsWith(w)));
let failed = 0;
for (const s of stories) {
  const t0 = Date.now();
  try { execFileSync(process.execPath, [path.join(QA, 'stories', s)], { env: { ...env, QA_ROLE: env.QA_ROLE || 'Джастин, sales' }, stdio: 'inherit', timeout: 10 * 60e3 }); console.log('✓ ' + s + ' ' + Math.round((Date.now() - t0) / 1000) + 's'); }
  catch (e) { failed++; console.log('✗ ' + s + ': ' + e.message.split('\n')[0]); }
}
stop();
if (!process.env.QA_KEEP) try { fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {}
process.exit(failed ? 1 : 0);
