import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { setup } from './helpers.mjs';

test('API needs a session; revoked users lose access at once', async () => {
  const t = setup();
  assert.equal((await t.req('GET', '/api/me', undefined, { authorization: '' })).status, 401);
  assert.equal((await t.req('GET', '/api/me')).json.email, 'justin@apexlocallabs.com');
  t.app.auth.revoke('justin@apexlocallabs.com');
  assert.equal((await t.req('GET', '/api/me')).status, 401);
});

test('Google claims: only verified company accounts', () => {
  const { app } = setup();
  const ok = { email: 'a@apexlocallabs.com', email_verified: true, hd: 'apexlocallabs.com', aud: 'cid', iss: 'https://accounts.google.com', exp: Date.now() / 1000 + 60 };
  assert.equal(app.auth.checkClaims(ok), null);
  assert.match(app.auth.checkClaims({ ...ok, email: 'a@gmail.com', hd: undefined }), /company/);
  assert.match(app.auth.checkClaims({ ...ok, email_verified: false }), /verified/);
  assert.match(app.auth.checkClaims({ ...ok, aud: 'other' }), /audience/);
});

test('CORS only for the app origin', async () => {
  const t = setup();
  assert.equal((await t.req('GET', '/health', undefined, { origin: 'https://app.test' })).headers['access-control-allow-origin'], 'https://app.test');
  assert.equal((await t.req('GET', '/health', undefined, { origin: 'https://evil.test' })).headers['access-control-allow-origin'], undefined);
});

test('day plan has the app data shape', async () => {
  const t = setup();
  const d = (await t.req('GET', '/api/day')).json;
  for (const k of ['contacts', 'events', 'promises', 'sms', 'calls', 'busy', 'conflicts', 'queue']) assert.ok(k in d, k);
  assert.ok(d.promises.length > 0);
  assert.ok(Object.keys(d.contacts).length > 0);
});

test('safe mode: only "Test Test" can be texted', async () => {
  const t = setup();
  const r = await t.req('POST', '/api/sms/lakeview', { message: 'hello' });
  assert.equal(r.status, 403);
  assert.equal(r.json.code, 'safe_mode');
  assert.equal((await t.req('POST', '/api/sms/test', { message: 'hello' })).status, 200);
  assert.equal(t.ghl.state.sent.length, 1);
});

test('SMS stays off until A2P is approved', async () => {
  const t = setup({ smsEnabled: false });
  assert.equal((await t.req('POST', '/api/sms/test', { message: 'hi' })).json.code, 'sms_disabled');
});

test('STOP: opt-out cancels scheduled messages and blocks sending', async () => {
  const t = setup();
  assert.equal((await t.req('POST', '/api/sms/test/schedule', { message: 'later', due: Date.now() + 864e5 })).status, 200);
  const w = await t.req('POST', '/webhooks/ghl', { type: 'InboundMessage', messageType: 'SMS', messageId: 'm1', contactId: 'test', body: 'STOP' });
  assert.equal(w.json.optOut, true);
  assert.equal(w.json.canceled, 1);
  assert.equal((await t.req('POST', '/api/sms/test', { message: 'hi' })).json.code, 'opted_out');
  assert.equal((await t.req('POST', '/api/sms/test/schedule', { message: 'x', due: 1 })).status, 403);
});

test('duplicate webhooks are processed once', async () => {
  const t = setup();
  const p = { type: 'OutboundMessage', messageType: 'CALL', messageId: 'call_test', contactId: 'test', callDuration: 95, callStatus: 'completed', dateAdded: '2026-12-05T10:00:00Z' };
  const a = await t.req('POST', '/webhooks/ghl', p);
  const b = await t.req('POST', '/webhooks/ghl', p);
  assert.ok(a.json.call);
  assert.equal(b.json.duplicate, true);
  assert.equal(t.db.prepare('SELECT COUNT(*) n FROM calls').get().n, 1);
});

test('webhook signature is checked when a public key is configured', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = publicKey.export({ type: 'spki', format: 'pem' });
  const t = setup({ ghl: { webhookPublicKey: pem } });
  const body = JSON.stringify({ type: 'ContactCreate', id: 'x' });
  const sig = crypto.sign('sha256', Buffer.from(body), privateKey).toString('base64');
  assert.equal((await t.req('POST', '/webhooks/ghl', body, { 'x-wh-signature': 'bad' })).status, 401);
  assert.equal((await t.req('POST', '/webhooks/ghl', body, { 'x-wh-signature': sig })).status, 200);
});

test('call -> transcript -> summary -> confirm creates note and task in the CRM', async () => {
  const t = setup();
  await t.req('POST', '/webhooks/ghl', { type: 'OutboundMessage', messageType: 'CALL', messageId: 'call_test', contactId: 'test', callDuration: 95, callStatus: 'completed' });
  await t.app.tick(Date.now() + 2 * 60e3);
  const call = t.db.prepare('SELECT * FROM calls').get();
  assert.ok(call.processed_at, 'summarized');
  assert.ok(call.next_step);
  // nothing in the CRM before confirmation
  assert.equal(t.ghl.state.notes.length, 0);
  const tasksBefore = t.ghl.state.tasks.length;
  const r = await t.req('POST', '/api/calls/' + call.id + '/confirm', { summary: call.summary, nextStep: 'Send the contract', due: '2026-12-11T10:00:00Z' });
  assert.equal(r.status, 200);
  assert.equal(t.ghl.state.notes.length, 1);
  assert.equal(t.ghl.state.tasks.length, tasksBefore + 1);
  assert.equal((await t.req('POST', '/api/calls/' + call.id + '/confirm', {})).json.already, true);
});

test('a call whose transcript never arrives is shown as "no recording"', async () => {
  const t = setup();
  await t.req('POST', '/webhooks/ghl', { type: 'InboundMessage', messageType: 'CALL', messageId: 'norec', contactId: 'test', callDuration: 60, callStatus: 'completed' });
  let now = Date.now();
  for (let i = 0; i < 10; i++) { now += 600 * 60e3; await t.app.tick(now); }
  const call = (await t.req('GET', '/api/day')).json.calls.find(c => c.id === 'call_norec');
  assert.equal(call.noRecording, true);
});

test('day: queue has new leads and contacts carry role, last note and CRM link', async () => {
  const t = setup();
  const d = (await t.req('GET', '/api/day')).json;
  const lead = d.queue.find(q => q.group === 2);
  assert.equal(d.contacts[lead.c].person, 'Rita Gomez');
  assert.equal(d.contacts[lead.c].role, 'Owner');
  const known = Object.values(d.contacts).find(c => c.person === 'Mike Ross');
  assert.ok(known.last);
  assert.match(known.url, /contacts\/detail\//);
});

test('summary retries while the transcript is not ready', async () => {
  const t = setup();
  await t.req('POST', '/webhooks/ghl', { type: 'InboundMessage', messageType: 'CALL', messageId: 'nope', contactId: 'test', callDuration: 60, callStatus: 'completed' });
  await t.app.tick(Date.now() + 2 * 60e3);
  const job = t.db.prepare('SELECT * FROM jobs').get();
  assert.equal(job.status, 'pending');
  assert.equal(job.attempts, 1);
});

test('app-placed calls are always logged; the app gets the safety settings to check before dialing', async () => {
  const t = setup();
  assert.equal((await t.req('POST', '/api/calls', { contactId: 'test', sec: 42 })).status, 200);
  const d = (await t.req('GET', '/api/day')).json;
  assert.equal(d.calls.length, 1);
  assert.deepEqual(d.safety, { safeMode: true, testContact: 'Test Test', smsEnabled: true });
});

test('spoken due dates become real task dates; what nobody can date stays text', async () => {
  const t = setup();
  const id = (await t.req('POST', '/api/calls', { contactId: 'test', sec: 42 })).json.id;
  await t.req('POST', '/api/calls/' + id + '/confirm', { nextStep: 'Call back', due: 'today, in 2 hours' });
  const task = t.ghl.state.tasks.at(-1);
  assert.ok(Math.abs(Date.parse(task.dueDate) - (Date.now() + 2 * 3600e3)) < 120e3);
  assert.match(task.body, /in 2 hours/);
  const id2 = (await t.req('POST', '/api/calls', { contactId: 'test', sec: 42 })).json.id;
  await t.req('POST', '/api/calls/' + id2 + '/confirm', { nextStep: 'Call back', due: 'when he is ready' });
  assert.equal(t.ghl.state.tasks.at(-1).dueDate, undefined);
});

test("only Justin's promises become his tasks, with dates; the client's go into the note", async () => {
  const t = setup();
  const id = (await t.req('POST', '/api/calls', { contactId: 'lakeview', sec: 312 })).json.id;
  const before = t.ghl.state.tasks.length;
  const r = await t.req('POST', '/api/calls/' + id + '/confirm', { summary: 'Call back. Plan by Thursday.', nextStep: 'Send the plan', due: 'Thursday', promises: [
    { text: 'Send the plan with pricing for all six locations', due: 'by Thursday', owner: 'sales' },
    { text: 'Call Mike Friday', due: 'Friday at 10am', owner: 'sales' },
    { text: 'Review the plan with David', due: '', owner: 'client' },
  ] });
  assert.equal(r.json.tasks, 2);
  const made = t.ghl.state.tasks.slice(before);
  assert.deepEqual(Array.from(made, x => x.title), ['Send the plan with pricing for all six locations', 'Call Mike Friday']);
  assert.ok(made.every(x => !isNaN(Date.parse(x.dueDate))));
  assert.equal(new Date(made[1].dueDate).getDay(), 5);
  assert.match(t.ghl.state.notes.at(-1).body, /Client promised: Review the plan with David/);
});

test('one-time sign-in link works once, company accounts only', async () => {
  const t = setup();
  assert.throws(() => t.app.auth.loginLink('x@gmail.com'), /only/);
  const code = new URL(t.app.auth.loginLink('justin@apexlocallabs.com')).searchParams.get('code');
  const r = await t.req('GET', '/auth/link?code=' + code, undefined, { authorization: '' });
  assert.equal(r.status, 302);
  assert.match(r.headers.Location, /#token=/);
  assert.equal((await t.req('GET', '/auth/link?code=' + code, undefined, { authorization: '' })).status, 403);
});

test('with a real CRM, unsigned webhooks are rejected', async () => {
  const t = setup({ ghl: { token: 'real', webhookPublicKey: '' } });
  assert.equal((await t.req('POST', '/webhooks/ghl', { type: 'InboundMessage', messageType: 'SMS', contactId: 'test', body: 'STOP' })).status, 401);
});

test('dev login is impossible once a real CRM token is configured', () => {
  const t = setup({ ghl: { token: 'real', webhookPublicKey: '' } });
  assert.throws(() => t.app.auth.devLogin('x@apexlocallabs.com'), /disabled/);
});

test('push subscription endpoint allowlist', async () => {
  const t = setup();
  const keys = { p256dh: 'x', auth: 'y' };
  assert.equal((await t.req('POST', '/api/push/subscribe', { sub: { endpoint: 'https://evil.test/x', keys } })).status, 400);
  assert.equal((await t.req('POST', '/api/push/subscribe', { sub: { endpoint: 'https://web.push.apple.com/abc', keys } })).status, 200);
});

test('SMS drafts come from the agent and are cached per inbound message', async () => {
  const t = setup();
  const a = (await t.req('GET', '/api/sms/harbor/drafts')).json.drafts;
  assert.ok(a.length >= 1);
  assert.ok(t.db.prepare('SELECT * FROM sms_drafts WHERE contact_id = ?').get('harbor'));
  // the last message is ours: nothing to answer, no draft
  assert.deepEqual((await t.req('GET', '/api/sms/lakeview/drafts')).json.drafts, []);
});

test('an old STOP in GHL (DND) blocks sending, and a double tap sends once', async () => {
  const t = setup({ smsEnabled: true, safeMode: false });
  const r = await t.req('POST', '/api/sms/metro', { message: 'Hi Tom' });
  assert.equal(r.status, 403);
  const sent = t.ghl.state.sent.length;
  const [a, b] = await Promise.all([t.req('POST', '/api/sms/harbor', { message: 'Thursday 2pm works' }), t.req('POST', '/api/sms/harbor', { message: 'Thursday 2pm works' })]);
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  assert.equal(t.ghl.state.sent.length, sent + 1);
});
