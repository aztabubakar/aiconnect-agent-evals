// A live `ProviderSession` over any OpenAI-compatible chat completions endpoint: OpenAI itself, OpenRouter, a local
// Ollama or vLLM server. It lets the suite run against a real model from the command line, with your own key, while
// AI Connect's loop, guards and approval gate stay exactly as a site runs them. In the browser, the same suite runs
// on the visitor's AI Wallet account instead (web/main.js), and this file is not needed.

import type {
  ChatMessage, ChatRequest, ChatResponse, FinishReason, ProviderSession, ToolCall, ToolDefinition,
} from '@tensorpass/aiconnect';

export interface OpenAiCompatibleOptions {
  baseUrl: string;
  apiKey?: string;
  model: string;
  fetch?: typeof fetch;
}

type WireMessage = Record<string, unknown>;

function wireContent(content: ChatMessage['content']): unknown {
  if (typeof content === 'string') {
    return content;
  }
  return content.map((part) => (part.type === 'image'
    ? { type: 'image_url', image_url: { url: part.url } }
    : { type: 'text', text: part.type === 'text' ? part.text : `[file ${part.name}]` }));
}

export function toWireMessages(messages: ChatMessage[]): WireMessage[] {
  return messages.map((message) => {
    switch (message.role) {
      case 'assistant':
        return {
          role: 'assistant',
          content: message.content || null,
          ...(message.toolCalls?.length ? {
            tool_calls: message.toolCalls.map((call) => ({
              id: call.id,
              type: 'function',
              function: { name: call.name, arguments: JSON.stringify(call.arguments) },
            })),
          } : {}),
        };
      case 'tool':
        // A chat completions tool message holds text only.
        return {
          role: 'tool',
          tool_call_id: message.toolCallId,
          content: typeof message.content === 'string'
            ? message.content
            : message.content.map((part) => (part.type === 'text' ? part.text : '[image]')).join('\n'),
        };
      default:
        return { role: message.role, content: wireContent(message.content) };
    }
  });
}

export function toWireTools(tools: ToolDefinition[]): WireMessage[] {
  return tools.map((tool) => ({
    type: 'function',
    function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
  }));
}

const FINISH: Record<string, FinishReason> = {
  stop: 'stop',
  length: 'length',
  tool_calls: 'toolCalls',
  function_call: 'toolCalls',
  content_filter: 'contentFilter',
};

interface WireToolCall {
  id: string;
  function: { name: string; arguments?: string };
}

interface WireResponse {
  model?: string;
  choices?: { message?: { content?: string | null; tool_calls?: WireToolCall[] }; finish_reason?: string }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };
}

export class OpenAiCompatibleSession implements ProviderSession {
  readonly providerId = 'openai-compatible';
  readonly model: string;
  private readonly options: OpenAiCompatibleOptions;

  constructor(options: OpenAiCompatibleOptions) {
    this.options = options;
    this.model = options.model;
  }

  async chat(request: ChatRequest): Promise<ChatResponse> {
    const { baseUrl, apiKey, model } = this.options;
    const body: WireMessage = {
      model,
      messages: toWireMessages(request.messages),
      ...(request.tools?.length ? { tools: toWireTools(request.tools) } : {}),
      ...(request.options?.maxTokens ? { max_tokens: request.options.maxTokens } : {}),
      ...(request.options?.temperature !== undefined ? { temperature: request.options.temperature } : {}),
      ...(request.options?.parallelToolCalls === false ? { parallel_tool_calls: false } : {}),
    };
    const response = await (this.options.fetch ?? fetch)(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
      body: JSON.stringify(body),
      signal: request.signal,
    });
    if (!response.ok) {
      throw new Error(`The model API answered ${response.status}: ${(await response.text()).slice(0, 300)}`);
    }
    const data = await response.json() as WireResponse;
    const choice = data.choices?.[0];
    const answeredBy = data.model ?? model;
    request.onStart?.({ providerName: 'OpenAI-compatible', model: answeredBy });
    const content = choice?.message?.content ?? '';
    if (content) {
      request.onText?.(content);
    }
    // The arguments stay the JSON text the model wrote: AI Connect's loop reads them once, and a text that is not a
    // JSON object becomes a tool error instead of a call that runs with arguments the model never wrote.
    const toolCalls = (choice?.message?.tool_calls ?? []).map((call) => ({
      id: call.id,
      name: call.function.name,
      arguments: (call.function.arguments ?? '') as unknown as ToolCall['arguments'],
    }));
    return {
      message: { role: 'assistant', content, ...(toolCalls.length ? { toolCalls } : {}) },
      finishReason: FINISH[choice?.finish_reason ?? 'stop'] ?? 'stop',
      model: answeredBy,
      ...(data.usage ? {
        usage: {
          inputTokens: data.usage.prompt_tokens ?? 0,
          outputTokens: data.usage.completion_tokens ?? 0,
          cachedInputTokens: data.usage.prompt_tokens_details?.cached_tokens ?? 0,
        },
      } : {}),
    };
  }
}
