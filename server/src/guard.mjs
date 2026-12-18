// Hard rules from spec section 8 that every outbound action goes through.
import { journal } from './db.mjs';

// Carrier opt-out keywords plus plain-language "don't text me" variants.
const STOP_WORDS = /^\s*(stop|stopall|unsubscribe|cancel|end|quit|optout|opt out|revoke)\s*[.!]*\s*$/i;
const STOP_PHRASES = /(don'?t|do not|stop)\s+(text|message|sms|contact)(ing)?\s+me|remove me from|не пишите|отпишите/i;

export function isOptOutMessage(body) {
  const t = String(body || '');
  return STOP_WORDS.test(t) || STOP_PHRASES.test(t);
}

export function isOptedOut(db, contactId) {
  return Boolean(db.prepare('SELECT 1 FROM opt_outs WHERE contact_id = ?').get(contactId));
}

// Opt-out cancels every scheduled message to that contact right away.
export function recordOptOut(db, contactId, source) {
  db.prepare('INSERT OR IGNORE INTO opt_outs (contact_id, ts, source) VALUES (?, ?, ?)').run(contactId, Date.now(), source);
  const r = db.prepare("UPDATE scheduled_sms SET status = 'canceled', reason = 'opt-out' WHERE contact_id = ? AND status = 'pending'").run(contactId);
  journal(db, 'consent.opt_out', { contactId, source, canceled: r.changes });
  return r.changes;
}

// The contact is on Do Not Disturb in GHL (an old STOP, or set by hand): all channels or SMS.
export function contactDnd(contact) {
  return Boolean(contact?.dnd || contact?.dndSettings?.SMS?.status === 'active');
}

export function isTestContact(contact, cfg) {
  const name = [contact?.firstName, contact?.lastName].filter(Boolean).join(' ') || contact?.name || contact?.contactName || '';
  return name.trim().toLowerCase() === cfg.testContactName.toLowerCase();
}

export class GuardError extends Error {
  constructor(code, message) { super(message); this.code = code; this.status = 403; }
}

// Throws GuardError if an outbound SMS to this contact is not allowed.
export function assertCanText(db, cfg, contact) {
  if (!cfg.smsEnabled) throw new GuardError('sms_disabled', 'SMS is off until the A2P registration is approved');
  if (isOptedOut(db, contact.id) || contactDnd(contact)) throw new GuardError('opted_out', 'The client opted out of messages (STOP)');
  if (cfg.safeMode && !isTestContact(contact, cfg)) throw new GuardError('safe_mode', 'Safe mode: only the "' + cfg.testContactName + '" contact can be messaged');
}

export function assertCanCall(cfg, contact) {
  if (cfg.safeMode && contact && !isTestContact(contact, cfg)) throw new GuardError('safe_mode', 'Safe mode: only the "' + cfg.testContactName + '" contact can be called');
}
