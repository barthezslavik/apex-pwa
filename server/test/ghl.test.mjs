import test from 'node:test';
import assert from 'node:assert/strict';
import { makeGhl } from '../src/ghl.mjs';

test('real GHL client sends auth + version headers and parses responses', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url: String(url), init }); return new Response(JSON.stringify({ contact: { id: 'c1' }, task: { id: 't1' } }), { status: 200 }); };
  const g = makeGhl({ token: 'tok', locationId: 'loc', baseUrl: 'https://ghl.test', userId: 'u1' }, { fetchImpl });
  assert.equal(g.mock, false);
  assert.equal((await g.getContact('c1')).id, 'c1');
  await g.createTask('c1', { title: 'Send contract', dueDate: '2026-12-11T10:00:00Z' });
  assert.equal(calls[0].init.headers.Authorization, 'Bearer tok');
  assert.equal(calls[0].init.headers.Version, '2021-07-28');
  assert.equal(calls[1].url, 'https://ghl.test/contacts/c1/tasks');
  assert.equal(JSON.parse(calls[1].init.body).title, 'Send contract');
});

test('cancelled and deleted appointments are skipped', async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ events: [{ id: 'a', appointmentStatus: 'confirmed' }, { id: 'b', appointmentStatus: 'cancelled' }, { id: 'c', deleted: true }] }), { status: 200 });
  const g = makeGhl({ token: 'tok', locationId: 'loc', baseUrl: 'https://ghl.test', userId: 'u' }, { fetchImpl });
  assert.deepEqual((await g.calendarEvents({ start: 0, end: 1 })).map(e => e.id), ['a']);
});

test('GHL errors carry the status; missing transcript returns null', async () => {
  const fetchImpl = async () => new Response('nope', { status: 404 });
  const g = makeGhl({ token: 'tok', locationId: 'loc', baseUrl: 'https://ghl.test' }, { fetchImpl });
  await assert.rejects(g.getContact('x'), e => e.status === 404);
  assert.equal(await g.transcription('m1'), null);
});
