import { config } from './config.mjs';
import { openDb } from './db.mjs';
import { makeApp } from './app.mjs';

const db = openDb(config.dbPath);
const app = makeApp({ db, cfg: config });
app.server().listen(config.port, config.host, () => console.log('apex-bridge-server on http://' + config.host + ':' + config.port, JSON.stringify(app.handle && { ghlMock: app.ghl.mock, aiMock: app.ai.mock, safeMode: config.safeMode })));

let busy = false;
setInterval(async () => {
  if (busy) return;
  busy = true;
  try { await app.tick(); } catch (e) { console.error('tick', e); } finally { busy = false; }
}, config.jobs.tickMs);

// Re-plan every user's day each morning and after restarts.
async function planAll() {
  for (const u of db.prepare('SELECT * FROM users WHERE active = 1').all()) await app.svc.planDay(u).catch(e => console.error('plan', e.message));
}
planAll();
setInterval(planAll, 30 * 60e3);
