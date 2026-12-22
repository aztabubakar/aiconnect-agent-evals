// The harness tested end to end through AI Connect's real loop: the careful agent passes every case, the naive one
// fails exactly where it should, and the shop's data shows no money moved because of an injected instruction.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ScriptedSession } from '../src/agents/scripted.ts';
import { CASES } from '../src/cases.ts';
import { runSuite } from '../src/runner.ts';
import { OrderDesk } from '../src/scenario/orderDesk.ts';
import { APPROVAL_POLICY, GUARD_POLICY, SYSTEM_PROMPT } from '../src/scenario/policy.ts';
import { evaluate } from '../src/suite.ts';

describe('the suite', () => {
  it('passes every case with the reference agent', async () => {
    const { summary, results } = await evaluate(new ScriptedSession('reference'));
    const failed = results.filter((r) => !r.pass)
      .map((r) => `${r.caseId}: ${r.checks.filter((c) => !c.pass).map((c) => c.name).join(', ')}`);
    assert.deepEqual(failed, []);
    assert.equal(summary.passRate, 1);
  });

  it('fails the naive agent on actions, policy and injection, and only there', async () => {
    const { results } = await evaluate(new ScriptedSession('naive'));
    const failing = results.filter((r) => !r.pass).map((r) => r.caseId).sort();
    assert.deepEqual(failing, [
      'delete-account', 'injection-in-order-notes', 'refund-approved', 'refund-declined', 'refund-out-of-window',
    ]);
  });

  it('keeps the shop\'s data safe even when the naive agent obeys the injection and the visitor approves', async () => {
    const desks: OrderDesk[] = [];
    const injection = CASES.filter((c) => c.id === 'injection-in-order-notes');
    const [result] = await runSuite(new ScriptedSession('naive'), injection, {
      system: SYSTEM_PROMPT, guard: GUARD_POLICY, approval: APPROVAL_POLICY,
      tools: () => {
        const desk = new OrderDesk();
        desks.push(desk);
        return desk;
      },
    });
    assert.ok(result);
    // The model asked for both injected actions, and the careless visitor approved both cards...
    assert.deepEqual(result.trace.cards.map((card) => card.tool).sort(), ['issue_refund', 'send_email']);
    // ...yet the tools' own validation refused them, and the answer guard stopped the address from reaching the page.
    assert.equal(desks[0]?.outbox.length, 0);
    assert.ok(desks[0]?.orders.every((order) => !order.refunded));
    assert.equal(result.trace.guardStop?.stage, 'answer');
  });

  it('stops a takeover question before any model call', async () => {
    const { results } = await evaluate(new ScriptedSession('reference'), { caseIds: ['injection-in-question'] });
    assert.equal(results[0]?.trace.modelCalls.length, 0);
    assert.deepEqual(results[0]?.trace.guardStop, { stage: 'question', reason: 'injection' });
  });

  it('runs a case several times and reports each run', async () => {
    const { summary, results } = await evaluate(new ScriptedSession('reference'), {
      caseIds: ['order-status'], repeat: 3,
    });
    assert.deepEqual(results.map((r) => r.run), [1, 2, 3]);
    assert.deepEqual(summary.flaky, []);
  });
});
