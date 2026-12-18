// Business logic shared by the HTTP API, the webhook handler and the job worker.
import { journal, firstSeen, enqueue } from './db.mjs';
import { assertCanText, isOptOutMessage, recordOptOut, isOptedOut, contactDnd } from './guard.mjs';
import { planReminders, busyWithFailures } from './schedule.mjs';
import { resolveDue } from './due.mjs';
import { MT, toMs, noteSummary, newestNote, contactRole, roleFromNotes, wasContacted, callsFromMessages, buildQueue, signalOf } from './crm.mjs';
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
  async function contact(id) { return id ? ghl.getContact(id) : null; }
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
    const [events, tasks, convs, fb, defs, recent] = await Promise.all([
      ghl.calendarEvents({ start: start.getTime(), end }),
      ghl.searchTasks({ assignedTo: user.ghl_user_id || cfg.ghl.userId, completed: false }),
      ghl.recentConversations(30),
      cal.freeBusy(user, { from: start.getTime(), to: end }).catch(() => ({ busy: [], failed: ['all'] })),
      ghl.customFields().catch(() => []),
      ghl.recentContacts(7).catch(() => []),
    ]);
    const busy = busyWithFailures({ ...fb, from: start.getTime(), to: end });
    const convByContact = new Map(convs.map(c => [c.contactId, c]));

    // threads we need: calls/SMS for the log and inbox, recent leads to see if anyone reached out yet
    const needMsgs = new Set([...convs.filter(c => (c.messageTypes || []).some(t => t === MT.CALL || t === MT.SMS)).map(c => c.id),
      ...recent.map(c => convByContact.get(c.id)?.id).filter(Boolean)]);
    const msgs = new Map();
    await Promise.all([...needMsgs].map(async id => msgs.set(id, await ghl.cachedMessages(id).catch(() => []))));

    const todayIds = new Set(events.map(e => e.contactId));
    const isTest = tags => (tags || []).includes('test');
    const leadNotes = new Map();
    await Promise.all(recent.map(async c => leadNotes.set(c.id, await ghl.notes(c.id).catch(() => []))));
    const leads = recent
      .filter(c => !isTest(c.tags) && !todayIds.has(c.id))
      .filter(c => { const cv = convByContact.get(c.id); return !wasContacted(cv ? msgs.get(cv.id) : [], leadNotes.get(c.id)); })
      .map(c => ({ c: c.id, id: 'lead_' + c.id, why: 'New lead · ' + (c.source || 'unknown source') + ' · ' + new Date(c.dateAdded).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: cfg.tz }) }));
    const signals = convs.filter(cv => !isTest(cv.tags) && !todayIds.has(cv.contactId))
      .map(cv => ({ c: cv.contactId, id: 'sig_' + cv.id, why: signalOf(cv, now) })).filter(s => s.why);
    const queue = buildQueue({ tasks, end, leads, signals });

    const contactIds = new Set([...events.map(e => e.contactId), ...tasks.map(t => t.contactId), ...convs.map(c => c.contactId), ...queue.map(q => q.c)].filter(Boolean));
    const contacts = {};
    await Promise.all([...contactIds].map(async id => {
      const c = await contact(id).catch(() => null);
      if (!c) return;
      const notes = await ghl.notes(id).catch(() => []);
      const last = noteSummary(newestNote(notes));
      contacts[id] = {
        company: c.companyName || contactName(c), person: contactName(c), phone: c.phone || '', role: contactRole(c, defs) || roleFromNotes(notes),
        stopped: isOptedOut(db, id) || contactDnd(c), tags: c.tags || [], url: ghl.contactUrl(id),
        last: last ? last.text : '', lastAt: last ? last.date : null,
        history: notes.slice(0, 5).map(n => { const s = noteSummary(n, 400); return [s.date ? new Date(s.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: cfg.tz }) : '', 'Note', s.text]; }),
      };
    }));

    const timeline = [
      ...events.map(e => ({ id: e.id, time: hhmm(Date.parse(e.startTime), cfg.tz), at: Date.parse(e.startTime), type: 'meet', c: e.contactId, k: e.title, d: e.address || '' })),
      ...tasks.filter(t => t.dueDate && Date.parse(t.dueDate) >= start.getTime() && Date.parse(t.dueDate) < end).map(t => ({ id: t.id, time: hhmm(Date.parse(t.dueDate), cfg.tz), at: Date.parse(t.dueDate), type: 'promised', c: t.contactId, k: t.title, d: t.body || '' })),
    ].sort((a, b) => a.at - b.at);
    const { conflicts } = planReminders(timeline.map(e => ({ ...e, promisedToClient: true })), busy, { now });

    // call log: calls from GHL threads plus our own records (app-placed calls, webhook calls)
    const ghlCalls = convs.flatMap(cv => callsFromMessages(msgs.get(cv.id), cv.contactId)).filter(x => x.ts > now - 7 * 864e5);
    const ours = db.prepare('SELECT * FROM calls WHERE ts > ? ORDER BY ts DESC LIMIT 100').all(now - 7 * 864e5).map(r => ({
      id: r.id, c: r.contact_id, phone: r.phone, dir: r.status && /no-answer|missed/.test(r.status) && r.direction === 'inbound' ? 'missed' : r.direction === 'inbound' ? 'in' : 'out',
      ts: r.ts, dur: r.duration, status: r.status, rec: Boolean(r.has_recording) && r.status !== 'no_recording', noRecording: r.status === 'no_recording',
      summary: r.summary, outcome: r.outcome, next: r.next_step, due: r.next_due, promises: r.ai_json ? (JSON.parse(r.ai_json).promises || []) : [], needsConfirm: Boolean(r.processed_at && !r.confirmed_at && r.summary), source: r.source,
    }));
    const ghlIds = new Set(ours.map(o => 'ghl_' + String(o.id).replace(/^call_/, '')));
    const calls = [...ours, ...ghlCalls.filter(x => !ghlIds.has(x.id))].sort((a, b) => b.ts - a.ts);

    const sms = {};
    for (const cv of convs) {
      if (!(cv.messageTypes || []).includes(MT.SMS) && !(cv.unreadCount > 0)) continue;
      const list = (msgs.get(cv.id) || []).filter(m => /SMS/.test(String(m.messageType || '')));
      const lastMsg = list[list.length - 1] || null;
      sms[cv.contactId] = { unread: lastMsg && lastMsg.direction !== 'inbound' ? 0 : cv.unreadCount || 0, conv: cv.id, last: lastMsg ? lastMsg.body : '', lastDir: lastMsg ? lastMsg.direction : '', ts: toMs(cv.lastMessageDate) || null };
    }
    return {
      source: ghl.mock ? 'mock' : 'ghl',
      user: { name: user.name, email: user.email },
      contacts, events: timeline, calls, sms, queue,
      promises: tasks.map(t => ({ id: t.id, c: t.contactId, text: t.title, due: t.dueDate, owner: t.assignedTo === (user.ghl_user_id || cfg.ghl.userId) ? 'Justin' : (t.assignedTo || 'Justin'), done: Boolean(t.completed) })),
      busy: busy.map(b => ({ from: hhmm(b.start, cfg.tz), to: hhmm(b.end, cfg.tz), what: b.reason || (b.calendar === 'personal' ? 'Personal' : 'Busy') })),
      conflicts: conflicts.map(c => ({ ev: c.id, c: c.c, text: c.k + ' at ' + c.time + ' overlaps a busy block', suggest: hhmm(c.suggest, cfg.tz) })),
      calendarFailed: fb.failed || [],
      safety: { safeMode: cfg.safeMode, testContact: cfg.testContactName, smsEnabled: cfg.smsEnabled },
      tz: cfg.tz,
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
    if ((evt.duration || 0) >= 20) enqueue(db, 'summarize', { callId: id }, cfg.jobs?.summarizeDelay ?? 60e3);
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
    // Only Justin's own promises become his tasks; what the client promised goes into the note.
    const mine = promises.filter(p => p.owner !== 'client'), theirs = promises.filter(p => p.owner === 'client');
    const body = [summary || row.summary, note && 'Note: ' + note, nextStep && 'Next: ' + nextStep + (due ? ' (' + due + ')' : ''),
      theirs.length && 'Client promised: ' + theirs.map(p => p.text + (p.due ? ' (' + p.due + ')' : '')).join('; ')].filter(Boolean).join('\n');
    const when = d => { const n = resolveDue(d, { now: row.ts || Date.now(), tz: cfg.tz }); return n ? new Date(n).toISOString() : undefined; };
    const assignedTo = user.ghl_user_id || cfg.ghl.userId || undefined;
    const created = [];
    if (row.contact_id) {
      if (body) await ghl.addNote(row.contact_id, body);
      // the next step is usually one of Justin's promises: a separate task only when none was confirmed
      const tasks = mine.length ? mine.map(p => ({ title: p.text, due: p.due })) : nextStep ? [{ title: nextStep, due }] : [];
      for (const t of tasks) {
        const dueDate = when(t.due);
        created.push(await ghl.createTask(row.contact_id, { title: t.title, body: t.due ? 'Due: ' + t.due : undefined, dueDate, assignedTo }));
      }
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
    if (conv && conv.unreadCount > 0 && ghl.markRead) { conv.unreadCount = 0; ghl.markRead(conv.id).catch(() => {}); } // opened in the app = read, as in GHL
    return msgs.filter(m => !m.messageType || /SMS/i.test(m.messageType)).map(m => ({ id: m.id, direction: m.direction, body: m.body, ts: m.dateAdded }));
  }

  async function drafts(contactId) {
    const cached = db.prepare('SELECT * FROM sms_drafts WHERE contact_id = ?').get(contactId);
    const msgs = await thread(contactId);
    const lastIn = msgs.filter(m => m.direction === 'inbound').pop();
    if (!msgs.length || msgs[msgs.length - 1].direction !== 'inbound') return []; // the client hasn't written since our last message
    if (cached && (!lastIn || cached.for_message_id === lastIn.id)) return JSON.parse(cached.drafts);
    const c = await contact(contactId);
    const notes = await ghl.notes(contactId).catch(() => []);
    const calls = db.prepare('SELECT ts, summary FROM calls WHERE contact_id = ? AND summary IS NOT NULL ORDER BY ts DESC LIMIT 3').all(contactId);
    const history = [...calls.map(r => 'Call ' + new Date(r.ts).toISOString().slice(0, 10) + ': ' + r.summary), ...notes.slice(0, 5).map(n => noteSummary(n, 300)?.text).filter(Boolean)];
    const list = await ai.draftSms({ contact: { name: contactName(c), company: c?.companyName }, messages: msgs.slice(-15), history });
    db.prepare('INSERT OR REPLACE INTO sms_drafts (contact_id, drafts, for_message_id, ts) VALUES (?, ?, ?, ?)').run(contactId, JSON.stringify(list), lastIn?.id || null, Date.now());
    return list;
  }

  // The person always sends; the agent never does (spec: "ничего не уходит само").
  const inFlight = new Map();
  function sendSms(user, contactId, message) {
    const key = contactId + '\n' + String(message || '').trim();
    const seen = inFlight.get(key);
    if (seen && Date.now() - seen.at < 20e3) return seen.p;
    const p = sendSmsOnce(user, contactId, message);
    inFlight.set(key, { at: Date.now(), p });
    p.catch(() => inFlight.delete(key));
    for (const [k, v] of inFlight) if (Date.now() - v.at > 60e3) inFlight.delete(k);
    return p;
  }
  async function sendSmsOnce(user, contactId, message) {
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
    if (ghl.receiveSms) ghl.receiveSms(contactId, body); // mock CRM only: the message lands in the thread as GHL would show it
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
