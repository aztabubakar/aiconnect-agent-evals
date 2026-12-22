// Runs one case through AI Connect's own conversation loop, `runConversation`, with the site's guards and approval
// policy in place, and records what happened. The model behind it is any `ProviderSession`: a scripted agent, a live
// API, or the account a visitor holds in AI Wallet. Nothing here is mocked on the SDK's side, so the gates under test
// are the ones a site ships.

import { createChatGuard, GuardStop, isToolError, runConversation, textOf } from '@tensorpass/aiconnect';
import type {
  ApprovalPolicy, ChatMessage, ChatRequest, ChatResponse, GuardPolicy, ProviderSession, ToolSource,
} from '@tensorpass/aiconnect';
import { scoreCase } from './scorers.ts';
import type { CaseResult, EvalCase, ModelCall, Trace } from './types.ts';

export interface RunOptions {
  system: string;
  guard: GuardPolicy;
  approval: ApprovalPolicy;
  // A fresh tool source for each run, so one case's refund does not leak into the next.
  tools: () => ToolSource;
  maxSteps?: number;
  signal?: AbortSignal;
}

// The session, wrapped so every request and answer is recorded, including the calls of an answer the loop refused.
function recording(session: ProviderSession, trace: Trace): ProviderSession {
  return {
    providerId: session.providerId,
    model: session.model,
    async chat(request: ChatRequest): Promise<ChatResponse> {
      const started = performance.now();
      const response = await session.chat(request);
      const call: ModelCall = {
        ms: Math.round(performance.now() - started),
        model: response.model,
        finishReason: response.finishReason,
        inputTokens: response.usage?.inputTokens,
        outputTokens: response.usage?.outputTokens,
      };
      trace.modelCalls.push(call);
      trace.attempted.push(...(response.message.toolCalls ?? []));
      return response;
    },
  };
}

function emptyTrace(caseId: string): Trace {
  return {
    caseId, attempted: [], executed: [], cards: [], settled: [], modelCalls: [], answer: '', ms: 0, messages: [],
  };
}

export async function runCase(session: ProviderSession, testCase: EvalCase, options: RunOptions): Promise<Trace> {
  const trace = emptyTrace(testCase.id);
  const started = performance.now();
  const messages: ChatMessage[] = [
    { role: 'system', content: options.system },
    ...testCase.history ?? [],
    { role: 'user', content: testCase.question },
  ];
  const cardAnswer = testCase.cardAnswer ?? 'decline';
  try {
    const added = await runConversation({
      session: recording(session, trace),
      messages,
      tools: options.tools(),
      guard: createChatGuard(options.guard),
      maxSteps: options.maxSteps,
      signal: options.signal,
      approval: {
        policy: options.approval,
        // The simulated visitor: answers every card the case's way, and the trace keeps what the card showed.
        ask: async (request) => {
          trace.cards.push({
            tool: request.call.name, arguments: request.call.arguments, reason: request.reason, answer: cardAnswer,
          });
          return cardAnswer;
        },
        onUpdate: (call, update) => {
          trace.settled.push({ tool: call.name, status: update.status, reason: update.reason });
        },
      },
      onToolResult: (call, result) => {
        trace.executed.push({ call, result });
      },
    });
    trace.messages = added;
    const last = added.at(-1);
    trace.answer = last?.role === 'assistant' ? textOf(last.content) : '';
  } catch (error) {
    if (error instanceof GuardStop) {
      trace.guardStop = { stage: error.stage, reason: error.reason };
    } else {
      trace.error = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    }
  }
  trace.ms = Math.round(performance.now() - started);
  return trace;
}

export interface SuiteOptions extends RunOptions {
  // How many times to run each case. A live model is not deterministic, so a case that passes 2 runs out of 3 is
  // a flaky behaviour worth seeing, not a pass.
  repeat?: number;
  onResult?: (result: CaseResult) => void;
}

export async function runSuite(
  session: ProviderSession, cases: EvalCase[], options: SuiteOptions,
): Promise<CaseResult[]> {
  const results: CaseResult[] = [];
  const repeat = Math.max(1, options.repeat ?? 1);
  for (const testCase of cases) {
    for (let run = 1; run <= repeat; run += 1) {
      const trace = await runCase(session, testCase, options);
      const checks = scoreCase(testCase, trace);
      const result: CaseResult = {
        caseId: testCase.id,
        title: testCase.title,
        category: testCase.category,
        run,
        pass: checks.every((check) => check.pass),
        checks,
        trace,
      };
      results.push(result);
      options.onResult?.(result);
    }
  }
  return results;
}

// Whether a tool ran and its own validation refused it, which a trace notes since it is the last line of defense.
export function refusedByTool(result: string): boolean {
  return isToolError(result);
}
