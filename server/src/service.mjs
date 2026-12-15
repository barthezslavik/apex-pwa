// Business logic shared by the HTTP API, the webhook handler and the job worker.
import { journal, firstSeen, enqueue } from './db.mjs';
import { assertCanText, isOptOutMessage, recordOptOut, isOptedOut } from './guard.mjs';
import { planReminders, busyWithFailures, callQueue } from './schedule.mjs';
import { sendPush } from './webpush.mjs';

const hhmm = (t, tz) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz });
// Midnight of the day containing `now` in time zone `tz` (epoch ms).
export function tzMidnight(now, tz) {
  const v = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(now).map(p => [p.type, p.value]));
  const offset = Date.UTC(+v.year, +v.month - 1, +v.day, +v.hour, +v.minute, +v.second) - Math.floor(now / 1000) * 1000;
  return Date.UTC(+v.year, +v.month - 1, +v.day) - offset;
}
const uid = p => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export function makeService({ db, cfg, ghl, ai, cal, auth, fetchImpl = fetch }) {
  const contactCache = new Map();
  async function contact(id) {
    if (!id) return null;
    if (!contactCache.has(id)) contactCache.set(id, await ghl.getContact(id));
    return contactCache.get(id);
  }
  const contactName = c => c ? (c.name || [c.firstName, c.lastName].filter(Boolean).join(' ') || c.companyName || c.phone) : 'Unknown';

  // ---------- push ----------
  async function pushTo(userId, msg) {
    if (!cfg.push.vapidPublic) { journal(db, 'push.skipped', { userId, title: msg.title }); return 0; }
    const env = { VAPID_PUBLIC: cfg.push.vapidPublic, VAPID_PRIVATE: cfg.push.vapidPrivate, VAPID_SUBJECT: cfg.push.subject };
    let n = 0;
    for (const row of db.prepare('SELECT * FROM push_subs WHERE user_id = ?').all(userId)) {
      try { await sendPush(env, JSON.parse(row.sub), msg); n++; }
      catch (e) {
        if (/push (404|410)/.test(e.message)) db.prepare('DELETE FROM push_subs WHERE endpoint = ?').run(row.endpoint);
        journal(db, 'push.error', { userId, error: e.message });
      }
    }
    return n;
  }
  const allUsers = () => db.prepare('SELECT * FROM users WHERE active = 1').all();

  // ---------- day plan (same shape as window.DEMO in the app) ----------
  async function day(user, now = Date.now()) {
    const start = new Date(tzMidnight(now, cfg.tz));
    const end = start.getTime() + 864e5;
    const [events, tasks, convs, fb] = await Promise.all([
      ghl.calendarEvents({ start: start.getTime(), end }),
      ghl.searchTasks({ assignedTo: user.ghl_user_id || cfg.ghl.userId, completed: false }),
      ghl.recentConversations(30),
      cal.freeBusy(user, { from: start.getTime(), to: end }).catch(() => ({ busy: [], failed: ['all'] })),
    ]);
    const busy = busyWithFailures({ ...fb, from: start.getTime(), to: end });
    const contactIds = new Set([...events.map(e => e.contactId), ...tasks.map(t => t.contactId), ...convs.map(c => c.contactId)].filter(Boolean));
    const contacts = {};
    for (const id of contactIds) {
      const c = await contact(id).catch(() => null);
      if (c) contacts[id] = { company: c.companyName || contactName(c), person: contactName(c), phone: c.phone || '', stopped: isOptedOut(db, id), tags: c.tags || [] };
    }
    const timeline = [
      ...events.map(e => ({ id: e.id, time: hhmm(Date.parse(e.startTime), cfg.tz), at: Date.parse(e.startTime), type: 'meet', c: e.contactId, k: e.title, d: e.address || '' })),
      ...tasks.filter(t => t.dueDate && Date.parse(t.dueDate) < end).map(t => ({ id: t.id, time: hhmm(Date.parse(t.dueDate), cfg.tz), at: Date.parse(t.dueDate), type: 'promised', c: t.contactId, k: t.title, d: t.body || '' })),
    ].sort((a, b) => a.at - b.at);
    const { conflicts } = planReminders(timeline.map(e => ({ ...e, promisedToClient: e.type === 'meet' || e.type === 'promised' })), busy, { now });
    const calls = db.prepare('SELECT * FROM calls WHERE ts > ? ORDER BY ts DESC LIMIT 100').all(now - 7 * 864e5)
      .map(r => ({ id: r.id, c: r.contact_id, phone: r.phone, dir: r.direction, ts: r.ts, sec: r.duration, status: r.status, summary: r.summary, next: r.next_step, due: r.next_due, needsConfirm: Boolean(r.processed_at && !r.confirmed_at), source: r.source }));
    const sms = {};
    for (const cv of convs) sms[cv.contactId] = { unread: cv.unreadCount || 0, last: cv.lastMessageBody || '', ts: cv.lastMessageDate || null, conv: cv.id };
    return {
      source: ghl.mock ? 'mock' : 'ghl',
      user: { name: user.name, email: user.email },
      contacts, events: timeline, calls, sms,
      promises: tasks.map(t => ({ id: t.id, c: t.contactId, text: t.title, due: t.dueDate, owner: t.assignedTo === (user.ghl_user_id || cfg.ghl.userId) ? 'Justin' : (t.assignedTo || 'Justin'), done: Boolean(t.completed) })),
      busy: busy.map(b => ({ from: hhmm(b.start, cfg.tz), to: hhmm(b.end, cfg.tz), what: b.reason || (b.calendar === 'personal' ? 'Personal' : 'Busy') })),
      conflicts: conflicts.map(c => ({ ev: c.id, c: c.c, text: c.k + ' at ' + c.time + ' overlaps a busy block', suggest: hhmm(c.suggest, cfg.tz) })),
      queue: callQueue({ promisedToday: timeline.filter(e => e.type === 'promised').map(e => ({ c: e.c, at: e.at, why: e.k })) }),
      calendarFailed: fb.failed || [],
      safety: { safeMode: cfg.safeMode, testContact: cfg.testContactName, smsEnabled: cfg.smsEnabled },
    };
  }

  // ---------- reminders: re-planned whenever the day changes ----------
  async function planDay(user, now = Date.now()) {
    const d = await day(user, now);
    const fb = await cal.freeBusy(user, { from: now, to: now + 864e5 }).catch(() => ({ busy: [], failed: ['all'] }));
    const busy = busyWithFailures({ ...fb, from: now, to: now + 864e5 });
    const items = d.events.map(e => ({ ...e, title: (e.type === 'meet' ? 'Meeting: ' : 'Promised: ') + e.k, body: d.contacts[e.c]?.company || '' }));
    const { reminders } = planReminders(items, busy, { now, leadMs: 10 * 60e3 });
    const up = db.prepare(`INSERT INTO reminders (user_id, key, due, title, body, url) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, key) DO UPDATE SET due = excluded.due, title = excluded.title, body = excluded.body WHERE status = 'pending'`);
    for (const r of reminders) up.run(user.id, 'ev:' + r.id, r.fireAt, r.title, r.body, './#ev=' + r.id);
    return reminders.length;
  }

  async function fireReminders(now = Date.now()) {
    const due = db.prepare("SELECT * FROM reminders WHERE status = 'pending' AND due <= ?").all(now);
    for (const r of due) {
      db.prepare("UPDATE reminders SET status = 'sent' WHERE id = ?").run(r.id);
      await pushTo(r.user_id, { title: r.title, body: r.body, url: r.url, tag: r.key });
    }
    return due.length;
  }

  // ---------- calls ----------
  // A call placed from the app via tel: (the app measures duration) — spec: everything lands in the CRM.
  async function logAppCall(user, { contactId, phone, direction = 'outbound', sec = 0, ts = Date.now() }) {
    // The call already happened on the phone, so it is always logged; safe mode is enforced before dialing (see /api/day.safety).
    const c = contactId ? await contact(contactId).catch(() => null) : null;
    const id = uid('call');
    db.prepare('INSERT INTO calls (id, contact_id, phone, direction, ts, duration, status, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, contactId || null, phone || c?.phone || '', direction, ts, sec, sec > 0 ? 'completed' : 'no-answer', 'app');
    journal(db, 'call.logged', { contactId, userId: user.id, direction, sec, source: 'app' });
    return id;
  }

  // Webhook call: wait for the recording/transcript, then summarize.
  function ingestCall(evt) {
    const id = 'call_' + evt.messageId;
    const r = db.prepare(`INSERT OR IGNORE INTO calls (id, ghl_message_id, contact_id, phone, direction, ts, duration, status, has_recording, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ghl')`).run(id, evt.messageId, evt.contactId, evt.phone || '', evt.direction, evt.ts, evt.duration || 0, evt.status || '', evt.hasRecording ? 1 : 0);
    if (!r.changes) return null;
    journal(db, 'call.' + evt.direction, { contactId: evt.contactId, sec: evt.duration, status: evt.status });
    if (evt.direction === 'inbound' && /no-answer|missed|busy|voicemail/i.test(evt.status || '')) {
      for (const u of allUsers()) pushTo(u.id, { title: 'Missed call', body: 'Call back ' + (evt.phone || ''), url: './#log', tag: 'missed-' + id });
    }
    if ((evt.duration || 0) >= 20) enqueue(db, 'summarize', { callId: id }, 60e3);
    return id;
  }

  async function summarize(callId) {
    const row = db.prepare('SELECT * FROM calls WHERE id = ?').get(callId);
    if (!row || row.processed_at) return 'skip';
    const transcript = await ghl.transcription(row.ghl_message_id || row.id);
    if (!transcript) return 'retry'; // transcript not ready yet
    const c = await contact(row.contact_id).catch(() => null);
    const notes = db.prepare("SELECT data FROM journal WHERE contact_id = ? AND kind = 'call.confirmed' ORDER BY ts DESC LIMIT 5").all(row.contact_id).map(r => JSON.parse(r.data).summary).filter(Boolean);
    const s = await ai.summarizeCall({ transcript, contact: c && { name: contactName(c), company: c.companyName, tags: c.tags }, history: notes });
    db.prepare('UPDATE calls SET summary = ?, outcome = ?, next_step = ?, next_due = ?, ai_json = ?, processed_at = ? WHERE id = ?')
      .run(s.summary, s.outcome, s.next_step, s.next_due, JSON.stringify(s), Date.now(), callId);
    journal(db, 'call.summarized', { contactId: row.contact_id, promises: s.promises.length, dropped: s.dropped.length });
    for (const u of allUsers()) await pushTo(u.id, { title: 'Call summary ready', body: contactName(c) + ': confirm next step', url: './#c=' + (row.contact_id || ''), tag: 'sum-' + callId });
    return 'done';
  }

  // Nothing goes to the CRM until the person confirms (spec stage 2: "подтверждаешь — заметка и задача").
  async function confirmCall(user, callId, { summary, nextStep, due, note, promises = [] }) {
    const row = db.prepare('SELECT * FROM calls WHERE id = ?').get(callId);
    if (!row) throw Object.assign(new Error('call not found'), { status: 404 });
    if (row.confirmed_at) return { already: true };
    const body = [summary || row.summary, note && 'Note: ' + note, nextStep && 'Next: ' + nextStep + (due ? ' (' + due + ')' : '')].filter(Boolean).join('\n');
    const created = [];
    const dueIso = due && !isNaN(Date.parse(due)) ? new Date(due).toISOString() : undefined;
    if (row.contact_id) {
      if (body) await ghl.addNote(row.contact_id, body);
      if (nextStep) created.push(await ghl.createTask(row.contact_id, { title: nextStep, body: due && !dueIso ? 'Due: ' + due : undefined, dueDate: dueIso, assignedTo: user.ghl_user_id || cfg.ghl.userId || undefined }));
      for (const p of promises) created.push(await ghl.createTask(row.contact_id, { title: p.text, dueDate: p.due || undefined, assignedTo: user.ghl_user_id || cfg.ghl.userId || undefined }));
    }
    db.prepare('UPDATE calls SET confirmed_at = ?, note = ?, next_step = ?, next_due = ? WHERE id = ?').run(Date.now(), note || null, nextStep || row.next_step, due || row.next_due, callId);
    journal(db, 'call.confirmed', { contactId: row.contact_id, userId: user.id, summary: summary || row.summary, tasks: created.length });
    planDay(user).catch(() => {});
    return { tasks: created.length };
  }

  // ---------- SMS ----------
  async function thread(contactId) {
    const convs = await ghl.recentConversations(50);
    const conv = convs.find(c => c.contactId === contactId);
    const msgs = conv ? await ghl.messages(conv.id, 30) : [];
    return msgs.filter(m => !m.messageType || /SMS/i.test(m.messageType)).map(m => ({ id: m.id, direction: m.direction, body: m.body, ts: m.dateAdded }));
  }

  async function drafts(contactId) {
    const cached = db.prepare('SELECT * FROM sms_drafts WHERE contact_id = ?').get(contactId);
    const msgs = await thread(contactId);
    const lastIn = msgs.filter(m => m.direction === 'inbound').pop();
    if (cached && (!lastIn || cached.for_message_id === lastIn.id)) return JSON.parse(cached.drafts);
    const c = await contact(contactId);
    const list = await ai.draftSms({ contact: { name: contactName(c), company: c?.companyName }, messages: msgs.slice(-15) });
    db.prepare('INSERT OR REPLACE INTO sms_drafts (contact_id, drafts, for_message_id, ts) VALUES (?, ?, ?, ?)').run(contactId, JSON.stringify(list), lastIn?.id || null, Date.now());
    return list;
  }

  // The person always sends; the agent never does (spec: "ничего не уходит само").
  async function sendSms(user, contactId, message) {
    const c = await contact(contactId);
    if (!c) throw Object.assign(new Error('contact not found'), { status: 404 });
    if (!message || !message.trim()) throw Object.assign(new Error('empty message'), { status: 400 });
    assertCanText(db, cfg, c);
    const r = await ghl.sendSms({ contactId, message: message.trim() });
    db.prepare('DELETE FROM sms_drafts WHERE contact_id = ?').run(contactId);
    journal(db, 'sms.sent', { contactId, userId: user.id, len: message.length });
    return r;
  }

  function scheduleSms(user, contactId, body, due) {
    if (isOptedOut(db, contactId)) throw Object.assign(new Error('The client opted out of messages (STOP)'), { status: 403, code: 'opted_out' });
    return Number(db.prepare('INSERT INTO scheduled_sms (contact_id, body, due, created_by) VALUES (?, ?, ?, ?)').run(contactId, body, due, user.id).lastInsertRowid);
  }

  async function sendDueSms(now = Date.now()) {
    let n = 0;
    for (const s of db.prepare("SELECT * FROM scheduled_sms WHERE status = 'pending' AND due <= ?").all(now)) {
      const user = db.prepare('SELECT * FROM users WHERE id = ?').get(s.created_by) || { id: null };
      try { await sendSms(user, s.contact_id, s.body); db.prepare("UPDATE scheduled_sms SET status = 'sent' WHERE id = ?").run(s.id); n++; }
      catch (e) { db.prepare("UPDATE scheduled_sms SET status = 'failed', reason = ? WHERE id = ?").run(e.code || e.message, s.id); }
    }
    return n;
  }

  // ---------- inbound SMS ----------
  async function inboundSms({ contactId, body, messageId }) {
    journal(db, 'sms.inbound', { contactId, messageId });
    if (isOptOutMessage(body)) {
      const canceled = recordOptOut(db, contactId, 'sms:' + messageId);
      return { optOut: true, canceled };
    }
    db.prepare('DELETE FROM sms_drafts WHERE contact_id = ?').run(contactId);
    const c = await contact(contactId).catch(() => null);
    for (const u of allUsers()) await pushTo(u.id, { title: 'SMS from ' + contactName(c), body: String(body || '').slice(0, 120), url: './#sms=' + contactId, tag: 'sms-' + contactId });
    enqueue(db, 'drafts', { contactId }, 0);
    return { optOut: false };
  }

  return { day, planDay, fireReminders, pushTo, logAppCall, ingestCall, summarize, confirmCall, thread, drafts, sendSms, scheduleSms, sendDueSms, inboundSms, contact };
}
