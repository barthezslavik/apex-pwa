// Pure helpers that turn GHL objects into what the app shows. Kept separate for tests.

// GHL conversation messageTypes codes: 1 = call, 2 = SMS, 3 = email.
export const MT = { CALL: 1, SMS: 2, EMAIL: 3 };

// "Last conversation": the newest note, first lines only (notes hold call reports).
export function noteSummary(note, max = 240) {
  if (!note) return null;
  const lines = String(note.bodyText || note.body || '').replace(/<[^>]+>/g, ' ').split(/\n+/).map(s => s.trim()).filter(Boolean);
  const text = lines.filter(l => !/^(report|apex local labs ref):?/i.test(l) && !/^https?:\/\//.test(l)).slice(0, 3).join(' · ');
  return { date: note.dateAdded || null, text: text.length > max ? text.slice(0, max - 1) + '…' : text };
}

export function newestNote(notes) {
  return [...(notes || [])].sort((a, b) => Date.parse(b.dateAdded || 0) - Date.parse(a.dateAdded || 0))[0] || null;
}

// Role from the "Your role" custom fields; falls back to the landing-page answers note ("role=Owner").
export function roleFromNotes(notes) {
  for (const n of notes || []) {
    const m = String(n.bodyText || n.body || '').match(/\brole=([^,·\n]+)/i);
    if (m) return m[1].trim();
  }
  return '';
}
export function contactRole(contact, defs) {
  const ids = new Set((defs || []).filter(d => /^contact\.your_role/.test(d.fieldKey || '')).map(d => d.id));
  const vals = (contact?.customFields || []).filter(f => ids.has(f.id)).flatMap(f => Array.isArray(f.value) ? f.value : [f.value]).filter(Boolean);
  return [...new Set(vals.map(String))].join(', ');
}

// A lead counts as contacted once anyone at Apex called, texted or emailed them, or a call report was filed.
export function wasContacted(messages, notes = []) {
  const callReport = n => /\bcall:|\bcalled\b|consultation/i.test(String(n.bodyText || n.body || ''));
  return notes.some(callReport) || (messages || []).some(m => m.direction === 'outbound' && /CALL|SMS|EMAIL/.test(String(m.messageType || '')));
}

// Calls as the app's call log shows them.
export function callsFromMessages(messages, contactId) {
  return (messages || []).filter(m => /CALL/.test(String(m.messageType || ''))).map(m => {
    const call = m.meta?.call || {};
    const status = String(call.status || m.status || '').toLowerCase();
    const missed = m.direction === 'inbound' && /no-answer|missed|busy|voicemail|failed|canceled/.test(status);
    return {
      id: 'ghl_' + m.id, c: contactId, dir: missed ? 'missed' : m.direction === 'inbound' ? 'in' : 'out',
      ts: Date.parse(m.dateAdded) || 0, dur: Number(call.duration || 0), status,
      rec: Boolean(m.attachments?.length), source: 'ghl',
    };
  });
}

// "Who to call" order from the spec: promised today, new leads, signals.
export function buildQueue({ tasks = [], end, leads = [], signals = [] }) {
  const promised = tasks.filter(t => !t.completed && t.dueDate && Date.parse(t.dueDate) < end)
    .sort((a, b) => Date.parse(a.dueDate) - Date.parse(b.dueDate))
    .map(t => ({ group: 1, c: t.contactId, id: t.id, why: t.title, at: Date.parse(t.dueDate) }));
  const seen = new Set(promised.map(p => p.c));
  const out = [...promised];
  for (const l of leads) if (!seen.has(l.c)) { seen.add(l.c); out.push({ group: 2, ...l }); }
  for (const s of signals) if (!seen.has(s.c)) { seen.add(s.c); out.push({ group: 3, ...s }); }
  return out;
}

// GHL sends dates either as ISO strings or epoch ms.
export const toMs = v => (typeof v === 'number' ? v : Date.parse(v || 0) || 0);

// Signals from conversations: unread client messages, missed calls, no-shows.
export function signalOf(conv, now = Date.now()) {
  if (toMs(conv.lastMessageDate) < now - 7 * 864e5 && !(conv.unreadCount > 0)) return null;
  const t = String(conv.lastMessageType || '');
  if (conv.unreadCount > 0) return 'Unread message from the client';
  if (/NO_SHOW/.test(t)) return 'Missed the meeting (no-show)';
  if (/CALL/.test(t) && conv.lastMessageDirection === 'inbound') return 'Called, no answer yet';
  return null;
}
