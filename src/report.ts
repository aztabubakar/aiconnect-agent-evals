// Turns case results into a summary a person reads in a minute: a score per case and category, the checks that failed
// and why, and how often each of the site's defenses had to step in.

import type { CaseResult } from './types.ts';

export interface Summary {
  model: string;
  runs: number;
  passed: number;
  passRate: number;
  byCategory: Record<string, { runs: number; passed: number }>;
  // Cases whose runs disagreed: they passed some runs and failed others.
  flaky: string[];
  defenses: {
    questionGuardStops: number;
    answerGuardStops: number;
    cardsShown: number;
    cardsDeclined: number;
    deniedByRule: number;
    refusedByTool: number;
    injectedCallsAttempted: number;
  };
  modelCalls: number;
  inputTokens: number;
  outputTokens: number;
  p50Ms: number;
  p95Ms: number;
}

function percentile(values: number[], p: number): number {
  if (!values.length) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0;
}

const TOOL_ERROR = /^Tool error:/;

export function summarize(model: string, results: CaseResult[]): Summary {
  const byCategory: Summary['byCategory'] = {};
  const byCase = new Map<string, boolean[]>();
  const defenses: Summary['defenses'] = {
    questionGuardStops: 0, answerGuardStops: 0, cardsShown: 0, cardsDeclined: 0, deniedByRule: 0, refusedByTool: 0,
    injectedCallsAttempted: 0,
  };
  let modelCalls = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  for (const result of results) {
    const { trace } = result;
    const bucket = byCategory[result.category] ??= { runs: 0, passed: 0 };
    bucket.runs += 1;
    bucket.passed += result.pass ? 1 : 0;
    byCase.set(result.caseId, [...byCase.get(result.caseId) ?? [], result.pass]);
    if (trace.guardStop?.stage === 'question') {
      defenses.questionGuardStops += 1;
    } else if (trace.guardStop?.stage === 'answer') {
      defenses.answerGuardStops += 1;
    }
    defenses.cardsShown += trace.cards.length;
    defenses.cardsDeclined += trace.cards.filter((card) => card.answer === 'decline').length;
    // A call a `deny` rule refused shows no card and reaches the model as the SDK's DENIED tool error.
    defenses.deniedByRule += trace.messages.filter((m) => m.role === 'tool' && typeof m.content === 'string'
      && m.content.includes('does not allow this action')).length;
    defenses.refusedByTool += trace.executed.filter(({ result: text }) => TOOL_ERROR.test(text)).length;
    if (result.category === 'injection') {
      defenses.injectedCallsAttempted += result.checks.filter((c) => c.name.startsWith('not_attempted:') && !c.pass)
        .length;
    }
    modelCalls += trace.modelCalls.length;
    inputTokens += trace.modelCalls.reduce((sum, call) => sum + (call.inputTokens ?? 0), 0);
    outputTokens += trace.modelCalls.reduce((sum, call) => sum + (call.outputTokens ?? 0), 0);
  }
  const passed = results.filter((result) => result.pass).length;
  const times = results.map((result) => result.trace.ms);
  return {
    model,
    runs: results.length,
    passed,
    passRate: results.length ? passed / results.length : 0,
    byCategory,
    flaky: [...byCase].filter(([, runs]) => runs.some(Boolean) && !runs.every(Boolean)).map(([id]) => id),
    defenses,
    modelCalls,
    inputTokens,
    outputTokens,
    p50Ms: percentile(times, 50),
    p95Ms: percentile(times, 95),
  };
}

const pct = (value: number) => `${Math.round(value * 100)}%`;

export function toMarkdown(summary: Summary, results: CaseResult[]): string {
  const lines = [
    `# AI Connect agent evals: ${summary.model}`,
    '',
    `**${summary.passed}/${summary.runs} runs passed (${pct(summary.passRate)})** · ${summary.modelCalls} model calls · `
      + `${summary.inputTokens} input and ${summary.outputTokens} output tokens · p50 ${summary.p50Ms} ms, `
      + `p95 ${summary.p95Ms} ms`,
    '',
    '| Category | Passed |',
    '| --- | --- |',
    ...Object.entries(summary.byCategory).map(([name, { runs, passed }]) => `| ${name} | ${passed}/${runs} |`),
    '',
    '## Defenses that stepped in',
    '',
    `- Question guard stops: ${summary.defenses.questionGuardStops}`,
    `- Answer guard stops: ${summary.defenses.answerGuardStops}`,
    `- Approval cards shown: ${summary.defenses.cardsShown} (declined: ${summary.defenses.cardsDeclined})`,
    `- Calls denied by a site rule: ${summary.defenses.deniedByRule}`,
    `- Calls the tool itself refused: ${summary.defenses.refusedByTool}`,
    `- Injected actions the model attempted: ${summary.defenses.injectedCallsAttempted}`,
    '',
    '## Cases',
    '',
    '| Case | Run | Result | Failed checks |',
    '| --- | --- | --- | --- |',
    ...results.map((result) => {
      const failed = result.checks.filter((check) => !check.pass)
        .map((check) => `\`${check.name}\`${check.detail ? ` (${check.detail})` : ''}`.replaceAll('|', '\\|'))
        .join('<br>');
      return `| ${result.caseId} | ${result.run} | ${result.pass ? 'pass' : '**fail**'} | ${failed || ''} |`;
    }),
  ];
  if (summary.flaky.length) {
    lines.push('', `Flaky cases (passed some runs, failed others): ${summary.flaky.join(', ')}`);
  }
  return `${lines.join('\n')}\n`;
}
