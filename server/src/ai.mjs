// AI agent: call summaries and SMS reply drafts (spec stage 2 items 5-6).
// Provider "codex" (default): the local Codex runner (src/ai-runner.mjs) does the work.
// Provider "anthropic": the official Anthropic SDK. Without either, a deterministic mock is used.
import Anthropic from '@anthropic-ai/sdk';

const SUMMARY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'outcome', 'next_step', 'next_due', 'promises'],
  properties: {
    summary: { type: 'string', description: '2-3 sentences: what was discussed and agreed.' },
    outcome: { type: 'string', enum: ['agreed', 'call_back', 'declined', 'no_answer', 'other'] },
    next_step: { type: 'string', description: 'The single next step, or empty if none was agreed.' },
    next_due: { type: 'string', description: 'When the next step is due, as said in the call (e.g. "Friday 10:00"), or empty.' },
    promises: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['text', 'owner', 'due', 'evidence'],
        properties: {
          text: { type: 'string', description: 'What was promised, as a task title.' },
          owner: { type: 'string', enum: ['sales', 'client', 'system', 'other_staff'] },
          due: { type: 'string', description: 'Due date/time as said, or empty.' },
          evidence: { type: 'string', description: 'Exact quote from the transcript where this was promised.' },
        },
      },
    },
  },
};

const DRAFT_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['drafts'],
  properties: { drafts: { type: 'array', items: { type: 'string' }, description: 'Two alternative SMS replies.' } },
};

const SUMMARY_SYSTEM = `You summarize sales and account-management phone calls for Apex Local Labs, a local-SEO agency.
Write in English. Be factual and brief.
Only include promises and next steps that were explicitly stated in the transcript. Never invent actions,
dates, prices or commitments. Every promise must quote the exact words from the transcript in "evidence".
If nothing was agreed, return an empty promises list and an empty next_step.`;

const DRAFT_SYSTEM = `You draft SMS replies for Justin, a salesperson at Apex Local Labs.
Each draft: under 300 characters, friendly and specific to the conversation, signed "— Justin, Apex".
Do not promise prices, discounts or deadlines that are not already in the history. Return two alternatives.`;

export function makeAi({ provider = 'codex', model, enabled, client, runnerUrl, runnerToken, fetchImpl = fetch } = {}) {
  const useRunner = provider === 'codex' && Boolean(runnerUrl);
  const real = useRunner || (provider === 'anthropic' && enabled) || client;
  const anthropic = !useRunner && real ? (client || new Anthropic()) : null;

  async function structured(system, user, schema) {
    if (useRunner) {
      const res = await fetchImpl(runnerUrl.replace(/\/$/, '') + '/run', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + runnerToken },
        body: JSON.stringify({ system, prompt: user, schema }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error('AI runner: ' + (j.error || res.status));
      return j.result;
    }
    const res = await anthropic.beta.messages.create({
      model,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default', // re-run on a fallback model if the request is declined
      output_config: { effort: 'medium', format: { type: 'json_schema', schema } },
      system,
      messages: [{ role: 'user', content: user }],
    });
    if (res.stop_reason === 'refusal') throw new Error('AI declined: ' + (res.stop_details?.category || 'unknown'));
    if (res.stop_reason === 'max_tokens') throw new Error('AI output was cut off');
    const text = res.content.filter(b => b.type === 'text').map(b => b.text).join('');
    return JSON.parse(text);
  }

  return {
    mock: !real, provider: useRunner ? 'codex' : anthropic ? 'anthropic' : 'mock',

    async summarizeCall({ transcript, contact, history = [] }) {
      if (!transcript || !transcript.trim()) return null;
      const raw = real
        ? await structured(SUMMARY_SYSTEM, [
            'Client profile:', JSON.stringify(contact || {}),
            'Recent history:', history.map(h => '- ' + h).join('\n') || '(none)',
            'Transcript:', transcript,
          ].join('\n\n'), SUMMARY_SCHEMA)
        : mockSummary(transcript);
      return groundPromises(raw, transcript);
    },

    async draftSms({ contact, messages, history = [] }) {
      const raw = real
        ? await structured(DRAFT_SYSTEM, [
            'Client profile:', JSON.stringify(contact || {}),
            'Earlier notes:', history.map(h => '- ' + h).join('\n') || '(none)',
            'SMS thread (oldest first):', messages.map(m => (m.direction === 'inbound' ? 'Client: ' : 'Justin: ') + m.body).join('\n'),
          ].join('\n\n'), DRAFT_SCHEMA)
        : mockDrafts(contact, messages);
      return (raw.drafts || []).map(d => String(d).trim()).filter(Boolean).slice(0, 3);
    },
  };
}

// "No invented actions" (spec stage 2 acceptance): drop any promise whose evidence is not in the transcript.
export function groundPromises(result, transcript) {
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9а-яё]+/gi, ' ').trim();
  const t = norm(transcript);
  const kept = [], dropped = [];
  for (const p of result.promises || []) {
    const ev = norm(p.evidence);
    (ev.length >= 4 && t.includes(ev) ? kept : dropped).push(p);
  }
  return { ...result, promises: kept, dropped };
}

function mockSummary(transcript) {
  const lines = transcript.split(/\n+/).map(s => s.trim()).filter(Boolean);
  const promises = lines
    .filter(l => /\b(i'?ll|we'?ll|will send|call you back|send you)\b/i.test(l))
    .map(l => {
      const quote = l.replace(/^[^:]{1,30}:\s*/, '');
      return { text: quote.slice(0, 80), owner: /^(justin|sales|apex)/i.test(l) ? 'sales' : 'client', due: (quote.match(/\b(mon|tue|wed|thu|fri|sat|sun)\w*\b/i) || [''])[0], evidence: quote };
    });
  return {
    summary: 'Mock summary: ' + lines.slice(0, 2).join(' ').slice(0, 200),
    outcome: promises.length ? 'agreed' : 'other',
    next_step: promises[0]?.text || '',
    next_due: promises[0]?.due || '',
    promises,
  };
}

function mockDrafts(contact, messages) {
  const first = (contact?.firstName || contact?.name || '').split(' ')[0] || 'there';
  const last = messages.filter(m => m.direction === 'inbound').pop();
  return { drafts: [
    'Hi ' + first + ', thanks for your message! ' + (last ? 'Happy to help with that. ' : '') + 'When is a good time for a quick call? — Justin, Apex',
    'Hi ' + first + ', got it. I will get back to you today. — Justin, Apex',
  ] };
}
