import test from 'node:test';
import assert from 'node:assert/strict';
import { makeAi, groundPromises } from '../src/ai.mjs';

const transcript = 'Justin: I will send you the contract on Friday.\nClient: Sounds good.';

test('promises without a quote from the transcript are dropped', () => {
  const r = groundPromises({ promises: [
    { text: 'Send contract', evidence: 'I will send you the contract on Friday' },
    { text: 'Give 20% discount', evidence: 'we will give you 20% off' },
  ] }, transcript);
  assert.deepEqual(r.promises.map(p => p.text), ['Send contract']);
  assert.equal(r.dropped.length, 1);
});

test('real client: structured output request, invented promise filtered', async () => {
  let sent;
  const client = { beta: { messages: { create: async (p) => { sent = p; return {
    stop_reason: 'end_turn',
    content: [{ type: 'text', text: JSON.stringify({ summary: 'Contract on Friday', outcome: 'agreed', next_step: 'Send contract', next_due: 'Friday',
      promises: [{ text: 'Send contract', owner: 'sales', due: 'Friday', evidence: 'send you the contract on Friday' }, { text: 'Free audit', owner: 'sales', due: '', evidence: 'free audit included' }] }) }],
  }; } } } };
  const ai = makeAi({ model: 'claude-opus-5-5', client });
  const s = await ai.summarizeCall({ transcript });
  assert.equal(sent.model, 'claude-opus-5-5');
  assert.equal(sent.output_config.format.type, 'json_schema');
  assert.equal(s.promises.length, 1);
  assert.equal(s.dropped[0].text, 'Free audit');
});

test('refusal is surfaced as an error, not parsed', async () => {
  const client = { beta: { messages: { create: async () => ({ stop_reason: 'refusal', stop_details: { category: 'cyber' }, content: [] }) } } };
  await assert.rejects(makeAi({ model: 'm', client }).summarizeCall({ transcript }), /declined/);
});

test('codex provider: sends system, prompt and schema to the runner; invented promise filtered', async () => {
  let req;
  const fetchImpl = async (url, init) => { req = { url, init }; return new Response(JSON.stringify({ result: { summary: 's', outcome: 'agreed', next_step: 'Send contract', next_due: 'Friday',
    promises: [{ text: 'Send contract', owner: 'sales', due: 'Friday', evidence: 'send you the contract on Friday' }, { text: 'Discount', owner: 'sales', due: '', evidence: 'ten percent off' }] } }), { status: 200 }); };
  const ai = makeAi({ provider: 'codex', runnerUrl: 'http://127.0.0.1:8792', runnerToken: 'tok', fetchImpl });
  assert.equal(ai.provider, 'codex');
  const s = await ai.summarizeCall({ transcript });
  assert.equal(req.url, 'http://127.0.0.1:8792/run');
  assert.equal(req.init.headers.Authorization, 'Bearer tok');
  assert.equal(JSON.parse(req.init.body).schema.required.includes('promises'), true);
  assert.deepEqual(s.promises.map(p => p.text), ['Send contract']);
});

test('codex runner errors surface', async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ error: 'codex exited 1' }), { status: 502 });
  await assert.rejects(makeAi({ runnerUrl: 'http://x', runnerToken: 't', fetchImpl }).summarizeCall({ transcript }), /codex exited/);
});

test('mock mode works without credentials', async () => {
  const ai = makeAi({});
  const s = await ai.summarizeCall({ transcript });
  assert.equal(ai.mock, true);
  assert.equal(s.promises.length, 1);
  assert.equal((await ai.draftSms({ contact: { name: 'Mike Ross' }, messages: [{ direction: 'inbound', body: 'hi' }] })).length, 2);
});
