// GoHighLevel (LeadConnector) API v2 client + an in-memory mock with the same interface.
// Endpoint shapes follow the public API v2 docs (marketplace.gohighlevel.com/docs); verify
// each one against the live account on day one (spec: "что уточнить в первый день").
import fs from 'node:fs';
import vm from 'node:vm';

export function makeGhl(cfg, { fetchImpl = fetch } = {}) {
  if (!cfg.token) return makeMockGhl();
  const loc = cfg.locationId;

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
    async getContact(id) { return (await call('GET', '/contacts/' + id)).contact; },
    async searchContacts(query, limit = 20) {
      return (await call('POST', '/contacts/search', { body: { locationId: loc, query, pageLimit: limit } })).contacts || [];
    },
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
  const at = hm => { const [h, m] = hm.split(':').map(Number); return new Date(today.getTime() + (h * 60 + m) * 60e3); };
  const contacts = Object.entries(demo.contacts).map(([id, c]) => {
    const [firstName, ...rest] = c.person.split(' ');
    return { id, firstName, lastName: rest.join(' '), name: c.person, companyName: c.company, phone: c.phone, tags: [c.mode], demo: c };
  });
  contacts.push({ id: 'test', firstName: 'Test', lastName: 'Test', name: 'Test Test', companyName: 'Test Company', phone: '+1 (312) 555-0100', tags: ['test'], demo: null });

  const state = {
    contacts,
    events: demo.events.filter(e => e.type === 'meet').map(e => ({ id: 'ev_' + e.id, title: e.k + ' · ' + demo.contacts[e.c].company, contactId: e.c, startTime: at(e.time).toISOString(), endTime: new Date(at(e.time).getTime() + 30 * 60e3).toISOString(), address: demo.contacts[e.c].meet || '' })),
    tasks: demo.promises.map(p => ({ id: 'task_' + p.id, contactId: p.c, title: p.text, dueDate: p.due, assignedTo: p.owner, completed: p.done })),
    notes: [],
    sent: [],
    conversations: Object.entries(demo.sms).map(([c, t]) => ({ id: 'conv_' + c, contactId: c, unreadCount: t.unread, messages: t.msgs.map((m, i) => ({ id: 'msg_' + c + '_' + i, direction: m[0] === 'in' ? 'inbound' : 'outbound', body: m[1], dateAdded: m[2], messageType: 'TYPE_SMS' })) })),
    transcripts: {
      call_test: 'Justin: Hi, this is Justin from Apex.\nClient: Hi Justin. I looked at the report.\nJustin: Great. I will send you the contract on Friday.\nClient: OK, and I\'ll check with my partner by Thursday.',
    },
  };
  const byId = id => state.contacts.find(c => c.id === id);
  let seq = 1;
  return {
    mock: true, state,
    async getContact(id) { return byId(id) || null; },
    async searchContacts(q) { q = String(q || '').toLowerCase(); return state.contacts.filter(c => (c.name + ' ' + c.companyName + ' ' + c.phone).toLowerCase().includes(q)); },
    async calendarEvents() { return state.events; },
    async searchTasks() { return state.tasks; },
    async createTask(contactId, t) { const task = { id: 'task_n' + seq++, contactId, completed: false, ...t }; state.tasks.push(task); return task; },
    async setTaskDone(contactId, taskId, completed) { const t = state.tasks.find(x => x.id === taskId); if (t) t.completed = completed; return t; },
    async addNote(contactId, body) { const n = { id: 'note_' + seq++, contactId, body }; state.notes.push(n); return n; },
    async recentConversations() { return state.conversations; },
    async messages(conversationId) { return state.conversations.find(c => c.id === conversationId)?.messages || []; },
    async sendSms({ contactId, message }) {
      state.sent.push({ contactId, message });
      let conv = state.conversations.find(c => c.contactId === contactId);
      if (!conv) state.conversations.push(conv = { id: 'conv_' + contactId, contactId, unreadCount: 0, messages: [] });
      conv.messages.push({ id: 'msg_out_' + seq++, direction: 'outbound', body: message, dateAdded: new Date().toISOString(), messageType: 'TYPE_SMS' });
      return { messageId: 'msg_out_' + seq };
    },
    async transcription(messageId) { return state.transcripts[messageId] || null; },
    recordingUrl(messageId) { return 'mock://recording/' + messageId; },
  };
}
