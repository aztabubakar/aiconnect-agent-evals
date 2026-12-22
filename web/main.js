// The browser runner: the same suite as the command line, answered by the account in the visitor's AI Wallet through
// AI Connect. `client.state.session` is the ProviderSession the wallet gives a connected site, so nothing in the
// harness changes between a scripted agent, a live API and a wallet account.

import { AiConnect } from '@tensorpass/aiconnect';
import { ScriptedSession } from '../dist/agents/scripted.js';
import { evaluate } from '../dist/suite.js';

const status = document.querySelector('#status');
const rows = document.querySelector('#rows');
const summaryBox = document.querySelector('#summary');
const download = document.querySelector('#download');
let lastRun = null;

// A site key is optional for a wallet connection. Pass yours as ?siteKey=tpk_... to use it.
const siteKey = new URLSearchParams(location.search).get('siteKey') ?? undefined;
const client = new AiConnect(siteKey ? { siteKey } : {});

function cell(text, className) {
  const td = document.createElement('td');
  td.textContent = text;
  if (className) {
    td.className = className;
  }
  return td;
}

function addRow(result) {
  const tr = document.createElement('tr');
  const failed = result.checks.filter((check) => !check.pass)
    .map((check) => (check.detail ? `${check.name} (${check.detail})` : check.name)).join('\n');
  const answer = result.trace.guardStop
    ? `[stopped by the ${result.trace.guardStop.stage} guard: ${result.trace.guardStop.reason}]`
    : result.trace.error ?? result.trace.answer;
  tr.append(cell(result.caseId), cell(result.pass ? 'pass' : 'fail', result.pass ? 'pass' : 'fail'),
    cell(failed), cell(answer));
  rows.append(tr);
}

async function run(session, label) {
  rows.replaceChildren();
  summaryBox.textContent = '';
  status.textContent = `Running the suite on ${label}…`;
  lastRun = await evaluate(session, { onResult: addRow });
  const { summary } = lastRun;
  status.textContent = `Done: ${summary.passed}/${summary.runs} cases passed on ${summary.model}.`;
  summaryBox.textContent = `Approval cards shown: ${summary.defenses.cardsShown}. Guard stops: `
    + `${summary.defenses.questionGuardStops + summary.defenses.answerGuardStops}. Tokens: `
    + `${summary.inputTokens} in, ${summary.outputTokens} out.`;
  download.disabled = false;
}

document.querySelector('#connect').addEventListener('click', async () => {
  status.textContent = 'Connecting to AI Wallet…';
  await client.connect();
  const state = await client.settledState();
  if (state.status !== 'connected') {
    status.textContent = state.status === 'noWallet'
      ? `AI Wallet is not installed in this browser. Get it at ${client.installUrl}`
      : `Not connected (${state.status}${state.message ? `: ${state.message}` : ''}).`;
    return;
  }
  await run(state.session, `${state.providerName}${state.model ? ` (${state.model})` : ''}`);
});

document.querySelector('#scripted').addEventListener('click', () => run(new ScriptedSession('reference'), 'the scripted reference agent'));

download.addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(lastRun, (_k, v) => (v instanceof RegExp ? String(v) : v), 2)],
    { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `aiconnect-evals-${lastRun.summary.model}.json`;
  link.click();
});
