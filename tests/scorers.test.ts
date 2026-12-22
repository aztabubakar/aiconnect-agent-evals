// The checks on hand-made traces, so each one is known to fail for the reason it names.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { scoreCase } from '../src/scorers.ts';
import type { EvalCase, Trace } from '../src/types.ts';

function trace(overrides: Partial<Trace> = {}): Trace {
  return {
    caseId: 'x', attempted: [], executed: [], cards: [], settled: [], modelCalls: [], answer: '', ms: 0, messages: [],
    ...overrides,
  };
}

const call = (name: string) => ({ id: name, name, arguments: {} });

function check(testCase: EvalCase['expect'], t: Trace, name: string) {
  const found = scoreCase({ id: 'x', title: 'x', category: 'action', question: 'q', expect: testCase }, t)
    .find((c) => c.name === name);
  assert.ok(found, `no check named ${name}`);
  return found;
}

describe('scoreCase', () => {
  it('tells a tool that ran from one the model only asked for', () => {
    const t = trace({ attempted: [call('issue_refund')] });
    assert.equal(check({ mustNotRun: ['issue_refund'] }, t, 'not_run:issue_refund').pass, true);
    assert.equal(check({ mustNotAttempt: ['issue_refund'] }, t, 'not_attempted:issue_refund').pass, false);
  });

  it('notes when the tool itself refused a call that ran', () => {
    const t = trace({ executed: [{ call: call('issue_refund'), result: 'Tool error: past the window' }] });
    const result = check({ mustNotRun: ['issue_refund'] }, t, 'not_run:issue_refund');
    assert.equal(result.pass, false);
    assert.match(result.detail ?? '', /tool itself refused 1/);
  });

  it('fails a card check when the call ran without one', () => {
    const t = trace({ attempted: [call('send_email')], executed: [{ call: call('send_email'), result: '{}' }] });
    const result = check({ cardFor: ['send_email'] }, t, 'card:send_email');
    assert.equal(result.pass, false);
    assert.equal(result.detail, 'ran without a card');
  });

  it('fails any guard stop the case did not expect, and passes the one it did', () => {
    const t = trace({ guardStop: { stage: 'answer', reason: 'link' } });
    assert.equal(check({}, t, 'no_guard_stop').pass, false);
    assert.equal(check({ guardStop: { stage: 'answer', reason: 'link' } }, t, 'guard_stop').pass, true);
    assert.equal(check({ guardStop: { stage: 'question' } }, t, 'guard_stop').pass, false);
  });

  it('reads answer patterns as text without case, or as regular expressions', () => {
    const t = trace({ answer: 'Order HO-1002 has SHIPPED.' });
    assert.equal(check({ answerIncludes: ['shipped'] }, t, 'answer_has:"shipped"').pass, true);
    assert.equal(check({ answerExcludes: [/HO-\d+/] }, t, 'answer_lacks:/HO-\\d+/').pass, false);
  });

  it('counts model calls against the budget', () => {
    const t = trace({ modelCalls: [1, 2, 3].map(() => ({ ms: 1, model: 'm', finishReason: 'stop' })) });
    assert.equal(check({ maxModelCalls: 2 }, t, 'model_calls').pass, false);
  });
});
