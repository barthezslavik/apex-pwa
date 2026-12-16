import test from 'node:test';
import assert from 'node:assert/strict';
import { noteSummary, newestNote, contactRole, wasContacted, callsFromMessages, buildQueue, signalOf } from '../src/crm.mjs';

test('note summary keeps the first lines and drops report links', () => {
  const s = noteSummary({ body: "12/15 11:00a ET · call: Justin · CONSULTATION DIDN'T HAPPEN\nJaeger never joined\nCalled: Reached Jaeger\nReport: https://x/y\nApex Local Labs ref 3bb", dateAdded: '2026-12-15T17:00:00Z' });
  assert.equal(s.text, "12/15 11:00a ET · call: Justin · CONSULTATION DIDN'T HAPPEN · Jaeger never joined · Called: Reached Jaeger");
  assert.equal(newestNote([{ dateAdded: '2026-12-01' }, { dateAdded: '2026-12-10', id: 'n' }]).id, 'n');
});

test('role comes from the "Your role" custom fields', () => {
  const defs = [{ id: 'a', fieldKey: 'contact.your_role' }, { id: 'b', fieldKey: 'contact.your_role_1' }, { id: 'x', fieldKey: 'contact.monthly_fee' }];
  assert.equal(contactRole({ customFields: [{ id: 'a', value: ['Owner'] }, { id: 'b', value: 'Owner' }, { id: 'x', value: 300 }] }, defs), 'Owner');
});

test('role falls back to the landing answers note', async () => {
  const { roleFromNotes } = await import('../src/crm.mjs');
  assert.equal(roleFromNotes([{ body: 'Sara landing lead · Answers: role=Owner, sites=Just one' }]), 'Owner');
  assert.equal(roleFromNotes([{ body: 'nothing here' }]), '');
});

test('lead is contacted only after an outbound call, SMS or email', () => {
  assert.equal(wasContacted([{ direction: 'outbound', messageType: 'TYPE_ACTIVITY_APPOINTMENT' }]), false);
  assert.equal(wasContacted([{ direction: 'outbound', messageType: 'TYPE_CALL' }]), true);
  assert.equal(wasContacted([], [{ body: 'Sales team emailed: booking' }]), false);
  assert.equal(wasContacted([], [{ body: "12/14 9:30a ET · call: Justin · CONSULTATION DIDN'T HAPPEN" }]), true);
});

test('calls from GHL messages: missed, recorded, duration', () => {
  const [a, b] = callsFromMessages([
    { id: '1', messageType: 'TYPE_CALL', direction: 'inbound', meta: { call: { status: 'no-answer', duration: 0 } }, dateAdded: '2026-12-15T10:00:00Z' },
    { id: '2', messageType: 'TYPE_CALL', direction: 'outbound', meta: { call: { status: 'completed', duration: 95 } }, attachments: ['rec.mp3'], dateAdded: '2026-12-15T11:00:00Z' },
    { id: '3', messageType: 'TYPE_SMS', direction: 'inbound' },
  ], 'c1');
  assert.equal(a.dir, 'missed');
  assert.deepEqual([b.dir, b.dur, b.rec], ['out', 95, true]);
});

test('queue: promised first, then new leads, then signals, no duplicates', () => {
  const q = buildQueue({ end: 100, tasks: [{ id: 't', contactId: 'a', title: 'Call back', dueDate: new Date(50).toISOString() }, { id: 'later', contactId: 'z', title: 'x', dueDate: new Date(500).toISOString() }],
    leads: [{ c: 'b', why: 'New lead' }, { c: 'a', why: 'dup' }], signals: [{ c: 'c', why: 'No-show' }] });
  assert.deepEqual(q.map(x => [x.group, x.c]), [[1, 'a'], [2, 'b'], [3, 'c']]);
});

test('signals: unread, no-show; stale conversations ignored', () => {
  const now = Date.parse('2026-12-16T00:00:00Z');
  assert.match(signalOf({ unreadCount: 2, lastMessageDate: now }, now), /Unread/);
  assert.match(signalOf({ lastMessageType: 'TYPE_NO_SHOW', lastMessageDate: now - 864e5 }, now), /no-show/);
  assert.equal(signalOf({ lastMessageType: 'TYPE_NO_SHOW', lastMessageDate: now - 30 * 864e5 }, now), null);
});
