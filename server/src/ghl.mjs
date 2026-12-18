// GoHighLevel (LeadConnector) API v2 client + an in-memory mock with the same interface.
// Endpoint shapes follow the public API v2 docs (marketplace.gohighlevel.com/docs); verify
// each one against the live account on day one (spec: "что уточнить в первый день").
import fs from 'node:fs';
import vm from 'node:vm';
import { resolveDue } from './due.mjs';

// Small TTL cache so a day sync doesn't refetch every note and thread each time.
function ttlCache(ms) {
  const m = new Map();
  return async (key, fn) => {
    const hit = m.get(key);
    if (hit && Date.now() - hit.t < ms) return hit.v;
    const v = await fn();
    m.set(key, { t: Date.now(), v });
    return v;
  };
}

export function makeGhl(cfg, { fetchImpl = fetch, cacheMs = 5 * 60e3 } = {}) {
  if (!cfg.token) return makeMockGhl();
  const loc = cfg.locationId;
  const cache = ttlCache(cacheMs);

  async function call(method, path, { query, body, version = '2021-07-28' } = {}) {
    const url = new URL(cfg.baseUrl + path);
    for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== '') url.searchParams.set(k, v);
    const res = await fetchImpl(url, {
      method,
      headers: { Authorization: 'Bearer ' + cfg.token, Version: version, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    if (!res.ok) throw Object.assign(new Error('GHL ' + method + ' ' + path + ' -> ' + res.status + ' ' + text.slice(0, 300)), { status: res.status });
    return text ? JSON.parse(text) : {};
  }

  return {
    mock: false,
    locationId: loc,
    contactUrl(id) { return 'https://app.leadconnectorhq.com/v2/location/' + loc + '/contacts/detail/' + id; },
    async getContact(id) { return cache('c:' + id, async () => (await call('GET', '/contacts/' + id)).contact); },
    async notes(contactId) { return cache('n:' + contactId, async () => (await call('GET', '/contacts/' + contactId + '/notes')).notes || []); },
    async customFields() { return cache('cf', async () => (await call('GET', '/locations/' + loc + '/customFields')).customFields || []); },
    async recentContacts(days = 7) {
      const r = await call('POST', '/contacts/search', { body: { locationId: loc, pageLimit: 50, sort: [{ field: 'dateAdded', direction: 'desc' }] } });
      return (r.contacts || []).filter(c => Date.parse(c.dateAdded) > Date.now() - days * 864e5);
    },
    async cachedMessages(conversationId) { return cache('m:' + conversationId, () => this.messages(conversationId, 50)); },
    async searchContacts(query, limit = 20) {
      return (await call('POST', '/contacts/search', { body: { locationId: loc, query, pageLimit: limit } })).contacts || [];
    },
    // The user's booking calendar: GHL computes its free slots from every calendar connected in GHL (work, personal...).
    async freeSlots({ start, end, tz }) {
      let calId = cfg.calendarId;
      if (!calId) {
        const r = await call('GET', '/calendars/', { query: { locationId: loc }, version: '2021-04-15' });
        const mine = (r.calendars || []).filter(c => c.isActive !== false && (!cfg.userId || (c.teamMembers || []).some(t => t.userId === cfg.userId)));
        calId = mine[0]?.id;
      }
      if (!calId) return null;
      const r = await call('GET', '/calendars/' + calId + '/free-slots', { query: { startDate: start, endDate: end, timezone: tz, userId: cfg.userId || undefined }, version: '2021-04-15' });
      return Object.entries(r).filter(([k]) => /^\d{4}-\d{2}-\d{2}$/.test(k)).flatMap(([, v]) => (v.slots || []).map(s => Date.parse(s))).filter(n => !isNaN(n)).sort((a, b) => a - b);
    },
    async markRead(conversationId) { return call('PUT', '/conversations/' + conversationId, { body: { locationId: loc, unreadCount: 0 }, version: '2021-04-15' }); },
    async calendarEvents({ start, end }) {
      const r = await call('GET', '/calendars/events', { query: { locationId: loc, startTime: start, endTime: end, userId: cfg.userId || undefined, calendarId: cfg.userId ? undefined : cfg.calendarId } });
      // GHL returns cancelled and deleted appointments too
      return (r.events || []).filter(e => !e.deleted && !/cancel/i.test(e.appointmentStatus || ''));
    },
    async searchTasks({ assignedTo, completed } = {}) {
      const r = await call('POST', '/locations/' + loc + '/tasks/search', { body: { assignedTo: assignedTo ? [assignedTo] : undefined, completed } });
      return r.tasks || [];
    },
    async createTask(contactId, { title, body, dueDate, assignedTo }) {
      return (await call('POST', '/contacts/' + contactId + '/tasks', { body: { title, body, dueDate, completed: false, assignedTo } })).task;
    },
    async setTaskDone(contactId, taskId, completed) {
      return call('PUT', '/contacts/' + contactId + '/tasks/' + taskId + '/completed', { body: { completed } });
    },
    async addNote(contactId, body) {
      return (await call('POST', '/contacts/' + contactId + '/notes', { body: { body, userId: cfg.userId || undefined } })).note;
    },
    async recentConversations(limit = 30) {
      const r = await call('GET', '/conversations/search', { query: { locationId: loc, limit, sort: 'desc', sortBy: 'last_message_date' }, version: '2021-04-15' });
      return r.conversations || [];
    },
    async messages(conversationId, limit = 30) {
      const r = await call('GET', '/conversations/' + conversationId + '/messages', { query: { limit }, version: '2021-04-15' });
      return r.messages?.messages || r.messages || [];
    },
    async sendSms({ contactId, message }) {
      return call('POST', '/conversations/messages', { body: { type: 'SMS', contactId, message, fromNumber: cfg.workNumber || undefined }, version: '2021-04-15' });
    },
    async transcription(messageId) {
      try {
        const r = await call('GET', '/conversations/locations/' + loc + '/messages/' + messageId + '/transcription', { version: '2021-04-15' });
        const parts = Array.isArray(r) ? r : r.transcription || r.sentences || [];
        if (typeof parts === 'string') return parts;
        return parts.map(p => (p.mediaChannel === 1 || p.speaker === 'agent' ? 'Justin: ' : 'Client: ') + (p.transcript || p.text || '')).join('\n');
      } catch (e) { if (e.status === 404) return null; throw e; }
    },
    recordingUrl(messageId) { return cfg.baseUrl + '/conversations/messages/' + messageId + '/locations/' + loc + '/recording'; },
  };
}

// ---------- mock: demo data from the app (data.js) shaped like GHL objects ----------
export function loadDemo() {
  const src = fs.readFileSync(new URL('../../data.js', import.meta.url), 'utf8');
  const sandbox = { window: {} };
  vm.runInNewContext(src, sandbox);
  return sandbox.window.DEMO;
}

export function makeMockGhl() {
  const demo = loadDemo();
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const iso = (s, opts) => { const n = resolveDue(s, opts); return n ? new Date(n).toISOString() : null; };
  const at = hm => { const [h, m] = hm.split(':').map(Number); return new Date(today.getTime() + (h * 60 + m) * 60e3); };
  const contacts = Object.entries(demo.contacts).map(([id, c]) => {
    const [firstName, ...rest] = c.person.split(' ');
    return { id, firstName, lastName: rest.join(' '), name: c.person, companyName: c.company, phone: c.phone, tags: [c.mode], dnd: Boolean(c.stopped), customFields: [{ id: 'cf_role', value: [c.role] }], demo: c };
  });
  contacts.push({ id: 'newlead', firstName: 'Rita', lastName: 'Gomez', name: 'Rita Gomez', companyName: 'Gomez Bakery', phone: '+1 (312) 555-0177', tags: ['sales'], source: 'apexlocalaudit.com', dateAdded: new Date().toISOString(), customFields: [{ id: 'cf_role', value: ['Owner'] }], demo: null });
  contacts.push({ id: 'test', firstName: 'Test', lastName: 'Test', name: 'Test Test', companyName: 'Test Company', phone: '+1 (312) 555-0100', tags: ['test'], demo: null });

  const state = {
    contacts,
    events: demo.events.filter(e => e.type === 'meet').map(e => ({ id: 'ev_' + e.id, title: e.k + ' · ' + demo.contacts[e.c].company, contactId: e.c, startTime: at(e.time).toISOString(), endTime: new Date(at(e.time).getTime() + 30 * 60e3).toISOString(), address: demo.contacts[e.c].meet || 'https://meet.google.com/' + ['qdx-ruvm-kfa', 'wpk-ahzt-mne', 'bvr-jqsx-ylo'][e.id.length % 3] })),
    tasks: demo.promises.map(p => ({ id: 'task_' + p.id, contactId: p.c, title: p.text, dueDate: iso(p.due), assignedTo: p.owner, completed: p.done })),
    notes: [],
    sent: [],
    conversations: Object.entries(demo.sms).map(([c, t]) => {
      const messages = t.msgs.map((m, i) => ({ id: 'msg_' + c + '_' + i, direction: m[0] === 'in' ? 'inbound' : 'outbound', body: m[1], dateAdded: iso(m[2], { past: true, defaultHour: 12 }) || new Date().toISOString(), messageType: 'TYPE_SMS' }));
      const last = messages[messages.length - 1];
      return { id: 'conv_' + c, contactId: c, unreadCount: last && last.direction === 'inbound' ? t.unread : 0, messageTypes: [2], lastMessageType: 'TYPE_SMS', lastMessageDate: last ? Date.parse(last.dateAdded) : Date.now(), lastMessageBody: last?.body, messages };
    }),
    transcripts: {
      msg_call_lakeview: [
        "Justin: Hi Mike, it's Justin from Apex Local Labs. Did you get a chance to look at the report for all six locations?",
        "Client: I did. Honestly, Naperville and Oak Park worry me. They're barely above four stars.",
        "Justin: Right. Naperville is at 4.1 with 58 reviews, Oak Park 4.0. Those two are where the plan starts.",
        "Client: My partner David wants to see numbers before we commit to all six.",
        "Justin: Makes sense. I'll send you the plan with pricing for all six locations by Thursday.",
        "Client: Good. David and I will go over it, and I'll give you an answer on Friday.",
        "Justin: Perfect. I'll call you Friday at 10am then.",
        "Client: Works for me. Talk then.",
      ].join('\n'),
      call_test: 'Justin: Hi, this is Justin from Apex.\nClient: Hi Justin. I looked at the report.\nJustin: Great. I will send you the contract on Friday.\nClient: OK, and I\'ll check with my partner by Thursday.',
    },
  };
  const byId = id => state.contacts.find(c => c.id === id);
  let seq = 1;
  return {
    mock: true, state, locationId: 'mock',
    contactUrl(id) { return 'https://app.leadconnectorhq.com/v2/location/mock/contacts/detail/' + id; },
    async getContact(id) { return byId(id) || null; },
    async notes(contactId) {
      const c = byId(contactId);
      return [...state.notes.filter(n => n.contactId === contactId).reverse(), ...((c && c.demo && c.demo.history) || []).map((h, i) => ({ id: 'hn' + i, body: h[1] + ': ' + h[2], dateAdded: new Date(Date.now() - (i + 1) * 864e5).toISOString() }))];
    },
    async customFields() { return [{ id: 'cf_role', fieldKey: 'contact.your_role', name: 'Your role' }]; },
    async recentContacts() { return state.contacts.filter(c => c.id === 'newlead'); },
    async cachedMessages(conversationId) { return this.messages(conversationId); },
    async searchContacts(q) { q = String(q || '').toLowerCase(); return state.contacts.filter(c => (c.name + ' ' + c.companyName + ' ' + c.phone).toLowerCase().includes(q)); },
    async calendarEvents() { return state.events; },
    async searchTasks() { return state.tasks; },
    async createTask(contactId, t) { const task = { id: 'task_n' + seq++, contactId, completed: false, ...t }; state.tasks.push(task); return task; },
    async setTaskDone(contactId, taskId, completed) { const t = state.tasks.find(x => x.id === taskId); if (t) t.completed = completed; return t; },
    async addNote(contactId, body) { const n = { id: 'note_' + seq++, contactId, body }; state.notes.push(n); return n; },
    async recentConversations() { return state.conversations; },
    async markRead(conversationId) { const c = state.conversations.find(x => x.id === conversationId); if (c) c.unreadCount = 0; return {}; },
    async messages(conversationId) { return state.conversations.find(c => c.id === conversationId)?.messages || []; },
    async sendSms({ contactId, message }) {
      state.sent.push({ contactId, message });
      let conv = state.conversations.find(c => c.contactId === contactId);
      if (!conv) state.conversations.push(conv = { id: 'conv_' + contactId, contactId, unreadCount: 0, messages: [] });
      conv.messages.push({ id: 'msg_out_' + seq++, direction: 'outbound', body: message, dateAdded: new Date().toISOString(), messageType: 'TYPE_SMS' });
      conv.lastMessageDate = Date.now(); conv.lastMessageBody = message; conv.lastMessageDirection = 'outbound'; conv.unreadCount = 0;
      return { messageId: 'msg_out_' + seq };
    },
    async transcription(messageId) { return state.transcripts[messageId] || null; },
    receiveSms(contactId, body) {
      let conv = state.conversations.find(c => c.contactId === contactId);
      if (!conv) state.conversations.push(conv = { id: 'conv_' + contactId, contactId, unreadCount: 0, messageTypes: [2], messages: [] });
      conv.messages.push({ id: 'msg_in_' + seq++, direction: 'inbound', body, dateAdded: new Date().toISOString(), messageType: 'TYPE_SMS' });
      conv.unreadCount = (conv.unreadCount || 0) + 1; conv.lastMessageDate = Date.now(); conv.lastMessageType = 'TYPE_SMS'; conv.lastMessageBody = body; conv.lastMessageDirection = 'inbound';
    },
    recordingUrl(messageId) { return 'mock://recording/' + messageId; },
  };
}
