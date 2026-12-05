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

test('mock mode works without credentials', async () => {
  const ai = makeAi({});
  const s = await ai.summarizeCall({ transcript });
  assert.equal(ai.mock, true);
  assert.equal(s.promises.length, 1);
  assert.equal((await ai.draftSms({ contact: { name: 'Mike Ross' }, messages: [{ direction: 'inbound', body: 'hi' }] })).length, 2);
});
