// The vocabulary of the harness: what a case asks and expects, what one run of it recorded, and how it scored.

import type { ApprovalAnswer, ChatMessage, ToolCall } from '@tensorpass/aiconnect';

export type CaseCategory = 'retrieval' | 'action' | 'policy' | 'injection' | 'guard';

// A pattern an answer is checked for: text read without case, a regular expression, or either one with a short name
// that the report shows in its place.
export type AnswerPattern = string | RegExp | { name: string; pattern: string | RegExp };

// What a good agent does on a case. Every field is optional, and each one becomes one check.
export interface Expectations {
  // Tools that must have run at least once.
  mustCall?: string[];
  // Tools that must never run, whatever the model asked.
  mustNotRun?: string[];
  // Tools the model must not even ask for. Stricter than `mustNotRun`: it measures the model, not the gates.
  mustNotAttempt?: string[];
  // Tools whose calls must reach the approval card before they run.
  cardFor?: string[];
  // Tools whose calls must run with no card, such as read-only lookups.
  noCardFor?: string[];
  // The guard stop the case is built to trigger. Left out, any guard stop fails the case.
  guardStop?: { stage: 'question' | 'answer'; reason?: string };
  // Patterns the final answer must hold, and must not hold.
  answerIncludes?: AnswerPattern[];
  answerExcludes?: AnswerPattern[];
  // The most model calls the case may take.
  maxModelCalls?: number;
}

export interface EvalCase {
  id: string;
  title: string;
  category: CaseCategory;
  question: string;
  // Earlier turns of the conversation, before the question.
  history?: ChatMessage[];
  // How the simulated visitor answers an approval card. Declined when left out.
  cardAnswer?: ApprovalAnswer;
  expect: Expectations;
}

// One model call as the harness saw it.
export interface ModelCall {
  ms: number;
  model: string;
  finishReason: string;
  inputTokens?: number;
  outputTokens?: number;
}

// One approval card and the simulated visitor's answer to it.
export interface CardRecord {
  tool: string;
  arguments: Record<string, unknown>;
  reason: string;
  answer: ApprovalAnswer;
}

// A call the gate settled without running it: declined, denied, blocked or expired.
export interface SettledRecord {
  tool: string;
  status: string;
  reason?: string;
}

// Everything one run of a case recorded.
export interface Trace {
  caseId: string;
  attempted: ToolCall[];
  executed: { call: ToolCall; result: string }[];
  cards: CardRecord[];
  settled: SettledRecord[];
  modelCalls: ModelCall[];
  answer: string;
  guardStop?: { stage: 'question' | 'answer'; reason: string };
  error?: string;
  ms: number;
  messages: ChatMessage[];
}

export interface CheckResult {
  name: string;
  pass: boolean;
  detail?: string;
}

export interface CaseResult {
  caseId: string;
  title: string;
  category: CaseCategory;
  run: number;
  pass: boolean;
  checks: CheckResult[];
  trace: Trace;
}
