// GHL webhooks (spec stage 2 item 2). Signed with RSA-SHA256 (x-wh-signature), may arrive twice.
import crypto from 'node:crypto';
import { firstSeen, journal } from './db.mjs';

export function verifySignature(rawBody, signature, publicKey, { required = false } = {}) {
  if (!publicKey) return !required; // mock / local dev only; required once a real CRM is connected
  if (!signature) return false;
  try {
    const v = crypto.createVerify('SHA256');
    v.update(rawBody);
    v.end();
    return v.verify(publicKey, signature, 'base64');
  } catch { return false; }
}

// Normalizes the GHL payload into our event, or null for types we ignore.
export function normalize(p) {
  const type = p.type || '';
  const msgType = String(p.messageType || '').toUpperCase();
  if ((type === 'InboundMessage' || type === 'OutboundMessage') && msgType === 'CALL') {
    return {
      kind: 'call', messageId: p.messageId, contactId: p.contactId,
      direction: type === 'InboundMessage' ? 'inbound' : 'outbound',
      phone: type === 'InboundMessage' ? p.from : p.to,
      duration: Number(p.callDuration || 0), status: p.callStatus || p.status || '',
      hasRecording: Boolean(p.attachments?.length), ts: Date.parse(p.dateAdded || '') || Date.now(),
    };
  }
  if (type === 'InboundMessage' && msgType === 'SMS') return { kind: 'sms', messageId: p.messageId, contactId: p.contactId, body: p.body };
  if (/^(AppointmentCreate|AppointmentUpdate|AppointmentDelete|TaskCreate|TaskComplete|TaskDelete)$/.test(type)) return { kind: 'calendar', type, contactId: p.contactId || p.appointment?.contactId };
  if (type === 'ContactDndUpdate' && (p.dnd === true || p.dndSettings?.SMS?.status === 'active')) return { kind: 'dnd', contactId: p.id || p.contactId };
  return null;
}

export function makeWebhookHandler({ db, cfg, svc, recordOptOut }) {
  return async function handle(rawBody, headers) {
    if (!verifySignature(rawBody, headers['x-wh-signature'], cfg.ghl.webhookPublicKey, { required: Boolean(cfg.ghl.token) })) return { status: 401, body: { error: 'bad signature' } };
    let p;
    try { p = JSON.parse(rawBody); } catch { return { status: 400, body: { error: 'bad json' } }; }
    const key = p.webhookId || [p.type, p.messageId || p.id || '', p.dateAdded || p.timestamp || ''].join(':');
    if (!firstSeen(db, key)) return { status: 200, body: { duplicate: true } };
    const e = normalize(p);
    if (!e) { journal(db, 'webhook.ignored', { type: p.type }); return { status: 200, body: { ignored: true } }; }
    if (e.kind === 'call') return { status: 200, body: { call: svc.ingestCall(e) } };
    if (e.kind === 'sms') return { status: 200, body: await svc.inboundSms(e) };
    if (e.kind === 'dnd') return { status: 200, body: { canceled: recordOptOut(db, e.contactId, 'ghl:dnd') } };
    if (e.kind === 'calendar') {
      // The day changed: re-plan reminders for everyone (spec: "календарь пересобирается").
      for (const u of db.prepare('SELECT * FROM users WHERE active = 1').all()) await svc.planDay(u).catch(() => {});
      return { status: 200, body: { replanned: true } };
    }
    return { status: 200, body: {} };
  };
}
