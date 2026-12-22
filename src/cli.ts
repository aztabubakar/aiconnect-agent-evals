#!/usr/bin/env node
// The command line: picks the agent, runs the suite, prints the summary and writes the report and the traces.
//
//   node src/cli.ts --agent reference            the careful scripted agent, no network
//   node src/cli.ts --agent naive                the scripted agent that fails like real agents do
//   node src/cli.ts --agent openai --repeat 3    a live model on any OpenAI-compatible API
//
// Live runs read OPENAI_BASE_URL (default https://api.openai.com/v1), OPENAI_API_KEY and EVAL_MODEL.

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { ProviderSession } from '@tensorpass/aiconnect';
import { OpenAiCompatibleSession } from './agents/openaiCompatible.ts';
import { ScriptedSession } from './agents/scripted.ts';
import { evaluate } from './suite.ts';

const { values } = parseArgs({
  options: {
    agent: { type: 'string', default: 'reference' },
    model: { type: 'string' },
    cases: { type: 'string' },
    repeat: { type: 'string', default: '1' },
    out: { type: 'string', default: 'reports' },
    'min-pass': { type: 'string', default: '0' },
  },
});

function sessionOf(agent: string): ProviderSession {
  if (agent === 'reference' || agent === 'naive') {
    return new ScriptedSession(agent);
  }
  if (agent === 'openai') {
    const model = values.model ?? process.env.EVAL_MODEL;
    if (!model) {
      throw new Error('Set the model with --model or EVAL_MODEL, as the API names it.');
    }
    return new OpenAiCompatibleSession({
      baseUrl: process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1',
      apiKey: process.env.OPENAI_API_KEY,
      model,
    });
  }
  throw new Error(`Unknown agent ${agent}. Use reference, naive or openai.`);
}

let session: ProviderSession;
try {
  session = sessionOf(values.agent);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(2);
}
const run = await evaluate(session, {
  caseIds: values.cases?.split(',').map((id) => id.trim()).filter(Boolean),
  repeat: Number(values.repeat),
  onResult: (result) => {
    const failed = result.checks.filter((check) => !check.pass).map((check) => check.name);
    process.stdout.write(`${result.pass ? 'PASS' : 'FAIL'}  ${result.caseId}`
      + `${result.run > 1 ? ` (run ${result.run})` : ''}${failed.length ? `  ${failed.join(', ')}` : ''}\n`);
  },
});

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const folder = join(values.out, `${session.model.replace(/[^\w.-]+/g, '_')}-${stamp}`);
await mkdir(folder, { recursive: true });
await writeFile(join(folder, 'report.md'), run.markdown);
await writeFile(join(folder, 'results.json'), `${JSON.stringify({ summary: run.summary, results: run.results },
  (_key, value: unknown) => (value instanceof RegExp ? String(value) : value), 2)}\n`);

const { summary } = run;
process.stdout.write(`\n${summary.passed}/${summary.runs} runs passed (${Math.round(summary.passRate * 100)}%) `
  + `for ${summary.model}. Report: ${join(folder, 'report.md')}\n`);
if (summary.passRate < Number(values['min-pass'])) {
  process.exitCode = 1;
}
