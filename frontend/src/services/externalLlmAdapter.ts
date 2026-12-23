import type { ModelAdapter, ModelRequest, ModelResponse, ModelStreamChunk } from '@nemoir/web-runtime';
import { apiClient } from './apiClient';
import { unwrapWebLLMSynthesisRequest } from './nemoRuntimeBridge';
import { stripReasoningThinkTags } from '../utils/slmCatalog';

export type ExternalLlmPreset = 'ollama' | 'lmstudio' | 'openai' | 'custom';

export interface ExternalLlmConfig {
  activeProvider: 'webgpu' | 'external';
  preset: ExternalLlmPreset;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export const EXTERNAL_LLM_PRESETS: Record<
  ExternalLlmPreset,
  { label: string; defaultBaseUrl: string; defaultModel: string; requiresKey: boolean; hint: string }
> = {
  ollama: {
    label: 'Ollama (Local)',
    defaultBaseUrl: 'http://localhost:11434/v1',
    defaultModel: 'qwen2.5-coder:7b',
    requiresKey: false,
    hint: 'Runs locally via Ollama — 0 cloud data sent, no API key needed.',
  },
  lmstudio: {
    label: 'LM Studio (Local)',
    defaultBaseUrl: 'http://localhost:1234/v1',
    defaultModel: 'qwen2.5-coder-7b-instruct',
    requiresKey: false,
    hint: 'Connects to LM Studio local server on port 1234.',
  },
  openai: {
    label: 'OpenAI API',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    requiresKey: true,
    hint: 'Uses your own OpenAI API key (stored in this browser tab only; cleared when the tab closes).',
  },
  custom: {
    label: 'OpenAI-Compatible',
    defaultBaseUrl: 'http://localhost:8080/v1',
    defaultModel: 'local-model',
    requiresKey: false,
    hint: 'Any OpenAI-compatible /v1 endpoint (vLLM, llama.cpp, OpenRouter, Groq).',
  },
};

export const DEFAULT_EXTERNAL_LLM_CONFIG: ExternalLlmConfig = {
  activeProvider: 'webgpu',
  preset: 'ollama',
  baseUrl: EXTERNAL_LLM_PRESETS.ollama.defaultBaseUrl,
  apiKey: '',
  model: EXTERNAL_LLM_PRESETS.ollama.defaultModel,
};

export interface ProbeExternalModelsResult {
  ok: boolean;
  models: string[];
  detail?: string;
}

export async function probeExternalLlmModels(
  baseUrl: string,
  apiKey?: string,
  signal?: AbortSignal
): Promise<ProbeExternalModelsResult> {
  const apiBase = apiClient.getBaseUrl().replace(/\/+$/, '');
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);
  const onCallerAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timeoutId);
      throw new DOMException('Aborted', 'AbortError');
    }
    signal.addEventListener('abort', onCallerAbort, { once: true });
  }
  try {
    const res = await fetch(`${apiBase}/api/v1/llm/models`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        base_url: baseUrl.trim(),
        api_key: apiKey?.trim() || undefined,
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return {
        ok: false,
        models: [],
        detail: text || `Backend proxy returned HTTP ${res.status}`,
      };
    }
    const json = (await res.json()) as ProbeExternalModelsResult;
    return {
      ok: Boolean(json.ok),
      models: Array.isArray(json.models) ? json.models : [],
      detail: json.detail,
    };
  } finally {
    clearTimeout(timeoutId);
    if (signal) {
      signal.removeEventListener('abort', onCallerAbort);
    }
  }
}

export async function streamExternalLlmCompletion(options: {
  config: ExternalLlmConfig;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  maxTokens?: number;
  temperature?: number;
  jsonMode?: boolean;
  signal?: AbortSignal;
  onToken?: (delta: string, accumulated: string) => void;
}): Promise<string> {
  const { config, messages, maxTokens = 768, temperature = 0.15, jsonMode = false, signal, onToken } =
    options;
  const apiBase = apiClient.getBaseUrl().replace(/\/+$/, '');
  const response = await fetch(`${apiBase}/api/v1/llm/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      base_url: config.baseUrl.trim(),
      api_key: config.apiKey.trim() || undefined,
      model: config.model.trim(),
      messages,
      max_tokens: maxTokens,
      temperature,
      stream: true,
      json_mode: jsonMode,
    }),
    signal,
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(errText || `External LLM request failed (HTTP ${response.status})`);
  }

  const contentType = response.headers.get('content-type') || '';
  if (!response.body || contentType.includes('application/json')) {
    const data = await response.json();
    const text = String(data?.content ?? data?.choices?.[0]?.message?.content ?? '');
    if (text) onToken?.(text, text);
    return text;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let accumulated = '';

  const processLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) return;
    const payloadStr = line.slice(5).trim();
    if (!payloadStr || payloadStr === '[DONE]') return;
    let parsed: any;
    try {
      parsed = JSON.parse(payloadStr);
    } catch {
      return;
    }
    if (parsed?.error) {
      throw new Error(String(parsed.error));
    }
    const delta =
      parsed?.choices?.[0]?.delta?.content ??
      parsed?.message?.content ??
      parsed?.choices?.[0]?.message?.content ??
      '';
    if (typeof delta === 'string' && delta.length > 0) {
      accumulated += delta;
      onToken?.(delta, accumulated);
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        buffer += decoder.decode();
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const rawLine of lines) {
        processLine(rawLine);
      }
    }
    if (buffer.trim()) {
      for (const tailLine of buffer.split(/\r?\n/)) {
        processLine(tailLine);
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore if already released
    }
  }

  return accumulated;
}

export function stripMarkdownJsonFence(text: string): string {
  const trimmed = text.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*\r?\n?([\s\S]*?)\r?\n?```$/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

export function wrapAsStageJson(rawText: string): string {
  const cleaned = stripMarkdownJsonFence(stripReasoningThinkTags(rawText));
  if (cleaned.startsWith('{')) {
    try {
      const parsed = JSON.parse(cleaned);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'answer' in parsed) {
        return JSON.stringify({
          ...parsed,
          answer:
            typeof parsed.answer === 'string'
              ? stripReasoningThinkTags(parsed.answer)
              : parsed.answer,
        });
      }
    } catch {
      // fall through and wrap plain markdown
    }
  }
  return JSON.stringify({ answer: cleaned });
}

export function createExternalLlmModelAdapter(
  config: ExternalLlmConfig,
  lifecycle?: {
    onStart?: (ac: AbortController) => void;
    onEnd?: (ac: AbortController) => void;
  }
): ModelAdapter {
  const toChatMessages = (request: ModelRequest) => {
    const unwrapped = unwrapWebLLMSynthesisRequest(request);
    return unwrapped.messages.map((m) => ({
      role: (m.role === 'system' || m.role === 'assistant' ? m.role : 'user') as
        | 'system'
        | 'user'
        | 'assistant',
      content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content),
    }));
  };

  const linkSignal = (callerSignal?: AbortSignal): { ac: AbortController; detach: () => void } => {
    const ac = new AbortController();
    const onAbort = () => ac.abort();
    if (callerSignal) {
      if (callerSignal.aborted) {
        ac.abort();
      } else {
        callerSignal.addEventListener('abort', onAbort, { once: true });
      }
    }
    return {
      ac,
      detach: () => callerSignal?.removeEventListener('abort', onAbort),
    };
  };

  return {
    async complete(request: ModelRequest): Promise<ModelResponse> {
      const { ac, detach } = linkSignal(request.signal);
      lifecycle?.onStart?.(ac);
      try {
        const raw = await streamExternalLlmCompletion({
          config,
          messages: toChatMessages(request),
          maxTokens: Number(request.options?.maxTokens ?? request.options?.max_tokens ?? 768),
          temperature: Number(request.options?.temperature ?? 0.15),
          jsonMode: false,
          signal: ac.signal,
        });
        return { content: wrapAsStageJson(raw), toolCalls: [] };
      } finally {
        detach();
        lifecycle?.onEnd?.(ac);
      }
    },
    async *stream(request: ModelRequest): AsyncIterable<ModelStreamChunk> {
      const { ac, detach } = linkSignal(request.signal);
      lifecycle?.onStart?.(ac);
      const deltas: string[] = [];
      let wake: (() => void) | null = null;
      let done = false;
      let err: unknown = null;
      let fullText = '';

      const run = streamExternalLlmCompletion({
        config,
        messages: toChatMessages(request),
        maxTokens: Number(request.options?.maxTokens ?? request.options?.max_tokens ?? 768),
        temperature: Number(request.options?.temperature ?? 0.15),
        jsonMode: false,
        signal: ac.signal,
        onToken: (delta) => {
          deltas.push(delta);
          if (wake) {
            const fn = wake;
            wake = null;
            fn();
          }
        },
      })
        .then((res) => {
          fullText = res;
        })
        .catch((e) => {
          err = e;
        })
        .finally(() => {
          done = true;
          if (wake) {
            const fn = wake;
            wake = null;
            fn();
          }
        });

      try {
        while (!done || deltas.length > 0) {
          if (deltas.length === 0) {
            await new Promise<void>((r) => {
              wake = r;
            });
          }
          while (deltas.length > 0) {
            yield { kind: 'delta', channel: 'assistant', text: deltas.shift()! };
          }
        }
        await run;
        if (err) throw err;
        yield {
          kind: 'completed',
          response: { content: wrapAsStageJson(fullText), toolCalls: [] },
        };
      } finally {
        if (!done && !ac.signal.aborted) {
          ac.abort();
        }
        detach();
        lifecycle?.onEnd?.(ac);
      }
    },
  };
}
