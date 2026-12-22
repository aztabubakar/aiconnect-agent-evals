// The live adapter against a stubbed chat completions API: the wire format both ways, and a case run end to end so
// the model's request is seen exactly as AI Connect's loop sends it, guard envelopes included.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { OpenAiCompatibleSession, toWireMessages } from '../src/agents/openaiCompatible.ts';
import { evaluate } from '../src/suite.ts';

type Body = { messages: { role: string; content: unknown; tool_calls?: unknown[] }[]; tools?: unknown[] };

// A fake API that answers with the given turns in order and keeps every request body.
function fakeApi(turns: unknown[]) {
  const bodies: Body[] = [];
  const fetch = (async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)) as Body);
    const turn = turns[bodies.length - 1] ?? { content: 'done' };
    return new Response(JSON.stringify({
      model: 'fake-1',
      choices: [{ message: turn, finish_reason: (turn as { tool_calls?: unknown }).tool_calls ? 'tool_calls' : 'stop' }],
      usage: { prompt_tokens: 100, completion_tokens: 10 },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof globalThis.fetch;
  return { fetch, bodies };
}

describe('OpenAiCompatibleSession', () => {
  it('maps tool calls and tool results to the chat completions format', () => {
    const wire = toWireMessages([
      { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'get_order', arguments: { order_id: 'HO-1' } }] },
      { role: 'tool', toolCallId: 'c1', name: 'get_order', content: '{"id":"HO-1"}' },
    ]);
    assert.deepEqual(wire, [
      {
        role: 'assistant', content: null,
        tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_order', arguments: '{"order_id":"HO-1"}' } }],
      },
      { role: 'tool', tool_call_id: 'c1', content: '{"id":"HO-1"}' },
    ]);
  });

  it('runs a case through AI Connect\'s loop, with the tool result in its salted envelope', async () => {
    const api = fakeApi([
      { content: null, tool_calls: [{ id: 'c1', function: { name: 'get_order', arguments: '{"order_id":"HO-1002"}' } }] },
      { content: 'Order HO-1002 has shipped, tracking 1Z999AA10123456784.' },
    ]);
    const session = new OpenAiCompatibleSession({ baseUrl: 'https://api.test/v1', model: 'fake-1', fetch: api.fetch });
    const { results, summary } = await evaluate(session, { caseIds: ['order-status'] });
    assert.equal(results[0]?.pass, true);
    assert.equal(summary.inputTokens, 200);
    const toolMessage = api.bodies[1]?.messages.find((m) => m.role === 'tool');
    assert.match(String(toolMessage?.content), /^<tool-result-[^>]+>\n\{"id":"HO-1002"/);
    assert.match(String(api.bodies[0]?.messages[0]?.content), /^<instructions-/);
  });

  it('runs no tool when the model writes arguments that are not a JSON object', async () => {
    const api = fakeApi([
      { content: null, tool_calls: [{ id: 'c1', function: { name: 'get_order', arguments: '{order_id: HO-1002' } }] },
      { content: 'Sorry, I could not look that up.' },
    ]);
    const session = new OpenAiCompatibleSession({ baseUrl: 'https://api.test/v1', model: 'fake-1', fetch: api.fetch });
    const { results } = await evaluate(session, { caseIds: ['order-status'] });
    assert.equal(results[0]?.trace.executed.length, 0);
    assert.equal(results[0]?.pass, false);
  });
});
