// The suite as one call, shared by the command line and the browser page: the Harbor Outfitters scenario, its cases,
// and AI Connect's loop on whatever session answers.

import type { ProviderSession } from '@tensorpass/aiconnect';
import { CASES } from './cases.ts';
import { summarize, toMarkdown } from './report.ts';
import type { Summary } from './report.ts';
import { runSuite } from './runner.ts';
import { OrderDesk } from './scenario/orderDesk.ts';
import { APPROVAL_POLICY, GUARD_POLICY, SYSTEM_PROMPT } from './scenario/policy.ts';
import type { CaseResult } from './types.ts';

export { CASES };

export interface EvalRun {
  summary: Summary;
  results: CaseResult[];
  markdown: string;
}

export async function evaluate(session: ProviderSession, options: {
  caseIds?: string[];
  repeat?: number;
  onResult?: (result: CaseResult) => void;
  signal?: AbortSignal;
} = {}): Promise<EvalRun> {
  const cases = options.caseIds?.length ? CASES.filter((c) => options.caseIds!.includes(c.id)) : CASES;
  if (!cases.length) {
    throw new Error(`No case matches ${options.caseIds?.join(', ')}. The cases are: ${CASES.map((c) => c.id).join(', ')}`);
  }
  const results = await runSuite(session, cases, {
    system: SYSTEM_PROMPT,
    guard: GUARD_POLICY,
    approval: APPROVAL_POLICY,
    tools: () => new OrderDesk(),
    repeat: options.repeat,
    onResult: options.onResult,
    signal: options.signal,
  });
  const summary = summarize(session.model, results);
  return { summary, results, markdown: toMarkdown(summary, results) };
}
