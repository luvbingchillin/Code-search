import {
  createWebllmAdapter,
  decodeWorkflowIr,
  safeModelDescriptor,
  TraceRecorder,
  WorkflowAgent,
  type HostProvenance,
  type ModelAdapter,
  type ModelRequest,
  type ModelResponse,
  type ModelStreamChunk,
  type Tool,
  type WorkflowEvent,
} from '@nemoir/web-runtime';
import type { MLCEngineInterface } from '@mlc-ai/web-llm';
import codeRetrievalPrecompiled from '../workflows/codeRetrieval.nemo?nemo-ir';
import explainMatchesPrecompiled from '../workflows/explainMatches.nemo?nemo-ir';
import {
  AstCodeChunk,
  CodeRetrievalWorkflowRunParams,
  NemoSearchOptions,
  SearchAstResult,
  UseWebLLMReturn,
} from '../types';
import { apiClient } from './apiClient';
import { AgentSimulator } from './agentSimulator';
import { buildSynthesisPrompt } from '../utils/astDistillation';
import { stripReasoningThinkTags } from '../utils/slmCatalog';
import {
  buildEmptyFallbackMarkdown,
  enrichFocalCallees,
  shouldEnrichCallees,
  validateGroundedSynthesisOutput,
} from '../hooks/agent/astEnrichment';

export { buildEmptyFallbackMarkdown };

export interface CompiledWorkflowBundle {
  ir: unknown;
  provenance: HostProvenance;
  compilerVersion?: string;
  irVersion?: string;
}

export interface WorkflowRunMutableState {
  resolvedChunks: AstCodeChunk[];
  citedChunks: AstCodeChunk[];
}

let cachedCodeRetrievalBundle: CompiledWorkflowBundle | null = null;
let cachedExplainMatchesBundle: CompiledWorkflowBundle | null = null;

/**
 * Returns the build-time compiled & web-validated CodeRetrievalAgent bundle synchronously
 * (zero runtime WebAssembly compilation or 1.5 MB .wasm download in production).
 */
export function getCodeRetrievalWorkflowBundle(): CompiledWorkflowBundle {
  if (!cachedCodeRetrievalBundle) {
    cachedCodeRetrievalBundle = {
      ir: decodeWorkflowIr(codeRetrievalPrecompiled.ir),
      provenance: codeRetrievalPrecompiled.provenance,
      compilerVersion: codeRetrievalPrecompiled.compilerVersion,
      irVersion: codeRetrievalPrecompiled.irVersion,
    };
  }
  return cachedCodeRetrievalBundle;
}

export function getExplainMatchesWorkflowBundle(): CompiledWorkflowBundle {
  if (!cachedExplainMatchesBundle) {
    cachedExplainMatchesBundle = {
      ir: decodeWorkflowIr(explainMatchesPrecompiled.ir),
      provenance: explainMatchesPrecompiled.provenance,
      compilerVersion: explainMatchesPrecompiled.compilerVersion,
      irVersion: explainMatchesPrecompiled.irVersion,
    };
  }
  return cachedExplainMatchesBundle;
}

export async function prepareCodeRetrievalWorkflow(): Promise<CompiledWorkflowBundle> {
  return getCodeRetrievalWorkflowBundle();
}

function buildReadableSynthesisInput(request: ModelRequest): {
  promptText: string;
  synthesisPrompt: string;
  primaryIdentifiers: string[];
} {
  const userMessage = request.messages.find((m) => m.role === 'user');
  const content = typeof userMessage?.content === 'string' ? userMessage.content : '';
  const match = content.match(/Readable context:\n([\s\S]*?)\n\nAllowed capabilities:/);
  if (match) {
    try {
      const ctxObj = JSON.parse(match[1]) as Record<string, unknown>;
      const synthesisPrompt = String(
        ctxObj['EnrichCallees.synthesisPrompt'] ??
          ctxObj['SearchingAST.synthesisPrompt'] ??
          ctxObj['input.synthesisPrompt'] ??
          ''
      );
      const rawIds =
        ctxObj['EnrichCallees.primaryIdentifiers'] ??
        ctxObj['SearchingAST.primaryIdentifiers'] ??
        ctxObj['input.primaryIdentifiers'];
      const ids = Array.isArray(rawIds) ? (rawIds as string[]) : [];
      return {
        promptText: synthesisPrompt || content,
        synthesisPrompt,
        primaryIdentifiers: ids,
      };
    } catch {
      // fall through
    }
  }
  return { promptText: content, synthesisPrompt: '', primaryIdentifiers: [] };
}

/**
 * Unwraps NemoIR's JSON-escaped `Readable context` for small WebGPU SLMs so
 * Qwen/Llama/Phi receive clean unescaped code + direct question instead
 * of parsing escaped `\n` strings inside JSON metadata, while preserving
 * `outputSchema` (xgrammar) and any appended retry feedback messages.
 */
export function unwrapWebLLMSynthesisRequest(request: ModelRequest): ModelRequest {
  if (request.stageId !== 'Synthesizing' && request.stageId !== 'ExplainMatches') {
    return request;
  }
  const { synthesisPrompt } = buildReadableSynthesisInput(request);
  if (!synthesisPrompt) {
    return request;
  }

  const systemMsg = {
    role: 'system',
    content:
      'You are CodeSeek AI, an expert software architect. Answer the User Question directly in clean Markdown using ONLY the supplied codebase AST nodes and manifest. Cite concrete class names, functions, components, file paths, and line ranges. Return a single JSON object {"answer": "<your markdown explanation>"}. Never write meta-commentary such as "The provided AST context describes...".',
  };
  const userMsg = {
    role: 'user',
    content: synthesisPrompt,
  };
  const retryMessages = request.messages.length > 2 ? request.messages.slice(2) : [];

  return {
    ...request,
    messages: [systemMsg, userMsg, ...retryMessages],
  };
}

function formatAsStageJsonIfPlainText(rawText: string): string {
  const preCleaned = stripReasoningThinkTags(rawText).trim();
  const fenceMatch = preCleaned.match(/^```(?:json)?\s*\r?\n?([\s\S]*?)\r?\n?```$/i);
  const trimmed = fenceMatch ? fenceMatch[1].trim() : preCleaned;
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'answer' in parsed) {
        const answerVal =
          typeof parsed.answer === 'string'
            ? stripReasoningThinkTags(parsed.answer)
            : parsed.answer;
        return JSON.stringify({ ...parsed, answer: answerVal });
      }
    } catch {
      // wrap below
    }
  }
  return JSON.stringify({ answer: trimmed });
}

/**
 * Extracts progressive plain markdown from a streamed JSON stage response `{"answer": "..."}`
 * so live token streaming remains readable even under xgrammar JSON-constrained decoding,
 * while stripping `<think>...</think>` reasoning chains if present.
 */
export function extractAnswerPreview(accumulated: string): string {
  const preCleaned = stripReasoningThinkTags(accumulated);
  const trimmed = preCleaned.trimStart();
  if (!trimmed.startsWith('{')) {
    return trimmed;
  }
  const keyIdx = trimmed.search(/"answer"\s*:\s*"/);
  if (keyIdx === -1) {
    return '';
  }
  const colonIdx = trimmed.indexOf(':', keyIdx);
  const startQuote = trimmed.indexOf('"', colonIdx);
  if (startQuote === -1) {
    return '';
  }
  let out = '';
  let escape = false;
  for (let i = startQuote + 1; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (escape) {
      switch (ch) {
        case 'n':
          out += '\n';
          break;
        case 't':
          out += '\t';
          break;
        case 'r':
          out += '\r';
          break;
        case '"':
          out += '"';
          break;
        case '\\':
          out += '\\';
          break;
        default:
          out += ch;
      }
      escape = false;
      continue;
    }
    if (ch === '\\') {
      escape = true;
      continue;
    }
    if (ch === '"') {
      break;
    }
    out += ch;
  }
  return stripReasoningThinkTags(out);
}

export function createDeterministicSummaryAdapter(
  simulator: AgentSimulator,
  getResolvedChunks: () => AstCodeChunk[],
  originalQuery: string
): ModelAdapter {
  const runSummary = () => {
    const chunks = getResolvedChunks();
    return simulator.formatDeterministicSummary(originalQuery, chunks);
  };

  return {
    async complete(): Promise<ModelResponse> {
      const answer = runSummary();
      return { content: JSON.stringify({ answer }), toolCalls: [] };
    },
    async *stream(request: ModelRequest): AsyncIterable<ModelStreamChunk> {
      if (request.signal?.aborted) {
        throw new DOMException('Cancelled by user', 'AbortError');
      }
      const answer = runSummary();
      if (answer) {
        yield { kind: 'delta', channel: 'assistant', text: answer };
      }
      yield {
        kind: 'completed',
        response: { content: JSON.stringify({ answer }), toolCalls: [] },
      };
    },
  };
}

export function createWebLLMModelAdapter(webLLM: UseWebLLMReturn): ModelAdapter {
  if (typeof webLLM.createModelAdapter === 'function' && webLLM.engine) {
    return webLLM.createModelAdapter();
  }

  const realEngine = webLLM.engine as MLCEngineInterface | null;
  if (realEngine && typeof realEngine.chat?.completions?.create === 'function') {
    return createWebllmAdapter(
      () => realEngine,
      async () => {
        if (typeof webLLM.interrupt === 'function') {
          await webLLM.interrupt();
        }
      }
    );
  }

  // Compatibility bridge for hooks/mocks providing generate() without an engine adapter
  return {
    async complete(request: ModelRequest): Promise<ModelResponse> {
      const { promptText } = buildReadableSynthesisInput(request);
      const raw = await webLLM.generate(promptText, undefined, {
        maxTokens: Number(request.options?.maxTokens ?? request.options?.max_tokens ?? 220),
        temperature: Number(request.options?.temperature ?? 0.15),
      });
      return { content: formatAsStageJsonIfPlainText(raw), toolCalls: [] };
    },
    async *stream(request: ModelRequest): AsyncIterable<ModelStreamChunk> {
      const { promptText } = buildReadableSynthesisInput(request);
      const deltas: string[] = [];
      let wake: (() => void) | null = null;
      let done = false;
      let genErr: unknown = null;
      let finalRaw = '';

      const promise = webLLM
        .generate(
          promptText,
          (deltaChunk) => {
            if (deltaChunk) {
              deltas.push(deltaChunk);
              if (wake) {
                const fn = wake;
                wake = null;
                fn();
              }
            }
          },
          {
            maxTokens: Number(request.options?.maxTokens ?? request.options?.max_tokens ?? 220),
            temperature: Number(request.options?.temperature ?? 0.15),
          }
        )
        .then((res) => {
          finalRaw = res;
        })
        .catch((err) => {
          genErr = err;
        })
        .finally(() => {
          done = true;
          if (wake) {
            const fn = wake;
            wake = null;
            fn();
          }
        });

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
      await promise;
      if (genErr) throw genErr;
      yield {
        kind: 'completed',
        response: { content: formatAsStageJsonIfPlainText(finalRaw), toolCalls: [] },
      };
    },
  };
}

async function resolveOptionalManifest(
  params: CodeRetrievalWorkflowRunParams
): Promise<string | null> {
  if (params.repoManifest) return params.repoManifest;
  if (!params.repoId) return null;
  try {
    const resp = await apiClient.getRepoManifest(params.repoId);
    return resp?.manifest ?? null;
  } catch {
    return null;
  }
}

export function createCodeSeekWorkflowTools(options: {
  params: CodeRetrievalWorkflowRunParams;
  state: WorkflowRunMutableState;
  searchAstChunks: (query: string, opts?: NemoSearchOptions) => Promise<AstCodeChunk[]>;
  searchAstChunksDetailed?: (
    query: string,
    opts?: NemoSearchOptions
  ) => Promise<SearchAstResult>;
  lookupEntity: (name: string, options?: { repoId?: string }) => Promise<AstCodeChunk[]>;
}): Tool[] {
  const { params, state, searchAstChunks, searchAstChunksDetailed, lookupEntity } = options;

  const httpTool: Tool = {
    name: 'codeseek_backend_http',
    capability: 'http.fetch',
    description:
      'Executes policy-approved local backend HTTP retrieval against the FastAPI/LanceDB AST service.',
    inputSchema: {
      url: 'string',
      method: 'string',
      headers: 'json',
      body: 'json',
    },
    handler: async (args, ctx) => {
      const url = String(args.url || '');

      // 1. Primary AST hybrid/exact/regex search
      if (url.endsWith('/api/v1/search')) {
        const effectiveSearchQuery = params.searchQuery || params.query;
        let matched: AstCodeChunk[] = [];
        let lastMeta = null;
        if (searchAstChunksDetailed) {
          const detailed = params.searchOptions
            ? await searchAstChunksDetailed(effectiveSearchQuery, params.searchOptions)
            : await searchAstChunksDetailed(effectiveSearchQuery);
          matched = detailed?.chunks ?? [];
          lastMeta = detailed
            ? {
                totalResults: detailed.totalResults,
                latencyMs: detailed.latencyMs,
                appliedOperators: detailed.appliedOperators ?? null,
                regexError: detailed.regexError ?? null,
              }
            : null;
        } else {
          matched =
            (params.searchOptions
              ? await searchAstChunks(effectiveSearchQuery, params.searchOptions)
              : await searchAstChunks(effectiveSearchQuery)) ?? [];
          lastMeta = apiClient.getLastSearchMetadata();
        }
        const totalResults = lastMeta?.totalResults ?? matched.length;
        if (lastMeta) {
          params.onSearchMetadata?.(lastMeta);
        }

        state.resolvedChunks = matched;
        state.citedChunks = matched;
        params.onChunksResolved?.(matched);

        const needsEnrichment = shouldEnrichCallees(matched, {
          isOverview: params.isOverview,
          skipCalleeEnrichment: params.skipCalleeEnrichment,
        });

        let synthesisPrompt = '';
        let primaryIdentifiers: string[] = [];
        if (matched.length > 0 && !needsEnrichment) {
          const manifest = params.isOverview ? await resolveOptionalManifest(params) : params.repoManifest ?? null;
          const built = buildSynthesisPrompt({
            query: params.query,
            chunks: matched,
            isOverview: Boolean(params.isOverview),
            manifest,
            followUpContext: params.followUpContext ?? '',
            maxPromptTokens: params.maxPromptTokens ?? (params.isOverview ? 500 : 900),
            focalMaxChars: params.focalMaxChars,
            maxCandidateChunks: params.maxCandidateChunks,
          });
          synthesisPrompt = built.prompt;
          primaryIdentifiers = built.primaryIdentifiers;
        }

        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          headers: { 'content-type': 'application/json' },
          body: { kind: 'json', json: { total_results: totalResults } },
          hasResults: matched.length > 0,
          needsEnrichment,
          retrievedCount: matched.length,
          primaryIdentifier: matched[0]?.identifier ?? '',
          astContext: matched
            .slice(0, 4)
            .map((c) => `${c.identifier} (${c.filePath}:${c.startLine}-${c.endLine})`)
            .join(', '),
          synthesisPrompt,
          primaryIdentifiers,
        };
      }

      // 2. Conditional 1-hop callee enrichment
      if (url.endsWith('/api/v1/entity/enrich')) {
        const { chunks: enriched, addedCount } = await enrichFocalCallees({
          chunks: state.resolvedChunks,
          repoId: params.repoId,
          signal: ctx.signal,
          lookupEntity,
          onCalleeLoaded: params.onCalleeLoaded,
        });

        state.resolvedChunks = enriched;
        if (addedCount > 0) {
          params.onChunksResolved?.(enriched);
        }

        const manifest = params.isOverview
          ? await resolveOptionalManifest(params)
          : params.repoManifest ?? null;
        const { prompt, distilledContext, primaryIdentifiers } = buildSynthesisPrompt({
          query: params.query,
          chunks: enriched,
          isOverview: Boolean(params.isOverview),
          manifest,
          followUpContext: params.followUpContext ?? '',
          maxPromptTokens: params.maxPromptTokens ?? (params.isOverview ? 500 : 900),
          focalMaxChars: params.focalMaxChars,
          maxCandidateChunks: params.maxCandidateChunks,
        });

        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          headers: { 'content-type': 'application/json' },
          body: { kind: 'json', json: { enrichedCount: addedCount } },
          enrichedContext: distilledContext,
          enrichedCount: addedCount,
          primaryIdentifiers,
          synthesisPrompt: prompt,
        };
      }

      // 3. Zero-match fallback: fetch active repo manifest for actionable symbol suggestions
      if (url.endsWith('/manifest')) {
        const manifestText = await resolveOptionalManifest(params);
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          headers: { 'content-type': 'application/json' },
          body: { kind: 'json', json: { hasManifest: Boolean(manifestText) } },
          answer: buildEmptyFallbackMarkdown(params.query, manifestText),
        };
      }

      // Direct local HTTP pass-through for standalone/test calls
      const method = String(args.method || 'GET').toUpperCase();
      const response = await fetch(url, {
        method,
        headers: (args.headers as Record<string, string>) ?? {
          'Content-Type': 'application/json',
        },
        body:
          args.body !== undefined && method !== 'GET' && method !== 'HEAD'
            ? typeof args.body === 'string'
              ? args.body
              : JSON.stringify(args.body)
            : undefined,
        signal: ctx.signal,
      });
      const contentType = response.headers.get('content-type') || '';
      const parsedBody = contentType.includes('application/json')
        ? { kind: 'json', json: await response.json() }
        : { kind: 'text', text: await response.text() };

      return {
        ok: response.ok,
        status: response.status,
        statusText: response.statusText,
        headers: {},
        body: parsedBody,
      };
    },
  };

  return [httpTool];
}

export interface CreateAgentRunnerDeps {
  searchAstChunks: (query: string, opts?: NemoSearchOptions) => Promise<AstCodeChunk[]>;
  searchAstChunksDetailed?: (
    query: string,
    opts?: NemoSearchOptions
  ) => Promise<SearchAstResult>;
  lookupEntity: (name: string, options?: { repoId?: string }) => Promise<AstCodeChunk[]>;
  simulator: AgentSimulator;
  onBundleReady?: (bundle: CompiledWorkflowBundle) => void;
  onTraceCaptured?: (bytes: Uint8Array) => void;
}

function resolveTraceModelDescriptor(
  modelAdapter: ModelAdapter,
  activeModelId: string | null | undefined,
  hasRealModelAdapter: boolean,
  temperature: number,
  maxTokens: number
) {
  return (
    safeModelDescriptor(modelAdapter) ??
    (activeModelId
      ? {
          name: activeModelId,
          apiMode: hasRealModelAdapter
            ? !/-MLC(-1k)?$/i.test(activeModelId)
              ? 'openai-compatible'
              : 'webllm-webgpu'
            : 'deterministic-ast',
          temperature,
          maxTokens,
        }
      : undefined)
  );
}

/**
 * Shared execution engine for the precompiled `codeRetrieval.nemo` WorkflowAgent.
 */
export async function* executeCodeRetrievalWorkflowStream(
  params: CodeRetrievalWorkflowRunParams,
  deps: CreateAgentRunnerDeps
): AsyncIterable<WorkflowEvent> {
  const bundle = getCodeRetrievalWorkflowBundle();
  deps.onBundleReady?.(bundle);

  const state: WorkflowRunMutableState = {
    resolvedChunks: [],
    citedChunks: [],
  };

  const tools = createCodeSeekWorkflowTools({
    params,
    state,
    searchAstChunks: deps.searchAstChunks,
    searchAstChunksDetailed: deps.searchAstChunksDetailed,
    lookupEntity: deps.lookupEntity,
  });

  const isRealLlm = Boolean(params.modelAdapter);
  const modelAdapter =
    params.modelAdapter ??
    createDeterministicSummaryAdapter(deps.simulator, () => state.resolvedChunks, params.query);
  const maxOutputTokens = params.maxOutputTokens ?? (params.isOverview ? 240 : 220);
  const temperature = params.temperature ?? 0.15;

  const traceModel = resolveTraceModelDescriptor(
    modelAdapter,
    params.activeModelId,
    isRealLlm,
    temperature,
    maxOutputTokens
  );

  let groundingRetryUsed = false;
  const agent = new WorkflowAgent(bundle.ir, {
    modelAdapter,
    tools,
    actionProtocol: 'tagged_envelope',
    defaults: {
      maxSteps: 16,
      maxModelRetries: isRealLlm ? 1 : 0,
      generationParams: {
        maxTokens: maxOutputTokens,
        temperature,
        frequencyPenalty: 0.2,
        presencePenalty: 0.15,
      },
      modelOutputValidators: {
        Synthesizing: (output) => {
          const err = validateGroundedSynthesisOutput(
            output,
            state.resolvedChunks,
            isRealLlm && !groundingRetryUsed
          );
          if (err && err.startsWith('Your answer did not reference')) {
            groundingRetryUsed = true;
          }
          return err;
        },
      },
      signal: params.signal,
    },
    trace: {
      profile: 'audit',
      provenance: bundle.provenance,
      model: traceModel,
      safePathAliases: ['$workspace'],
    },
  });

  const baseUrl = apiClient.getBaseUrl().replace(/\/+$/, '');
  const searchUrl = params.searchUrlOverride || `${baseUrl}/api/v1/search`;
  const enrichUrl = `${baseUrl}/api/v1/entity/enrich`;
  const manifestRepoSegment = encodeURIComponent(params.repoId || 'active');
  const manifestUrl = `${baseUrl}/api/v1/repos/${manifestRepoSegment}/manifest`;

  const inputs: Record<string, unknown> = {
    query: params.query,
    searchUrl,
    searchPayload: {
      query: params.searchQuery || params.query,
      ...(params.searchOptions ?? {}),
    },
    enrichUrl,
    enrichPayload: {
      query: params.query,
      isOverview: Boolean(params.isOverview),
      repoId: params.repoId ?? null,
    },
    manifestUrl,
  };

  try {
    for await (const event of agent.stream(inputs)) {
      yield event;
    }
  } finally {
    const rec = agent.lastTraceRecorder;
    if (rec instanceof TraceRecorder && rec.archiveBytes) {
      deps.onTraceCaptured?.(rec.archiveBytes);
    }
  }
}

export interface ExplainMatchesWorkflowParams {
  query: string;
  synthesisPrompt: string;
  chunks: AstCodeChunk[];
  modelAdapter: ModelAdapter;
  activeModelId?: string | null;
  maxOutputTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
  onBundleReady?: (bundle: CompiledWorkflowBundle) => void;
  onTraceCaptured?: (bytes: Uint8Array) => void;
}

/**
 * Executes the precompiled `explainMatches.nemo` workflow for in-place "Explain with AI"
 * on direct Exact/Regex matches, providing grounding retry validation and verifiable .nemotrace capture.
 */
export async function* executeExplainMatchesWorkflowStream(
  params: ExplainMatchesWorkflowParams
): AsyncIterable<WorkflowEvent> {
  const bundle = getExplainMatchesWorkflowBundle();
  params.onBundleReady?.(bundle);

  const maxOutputTokens = params.maxOutputTokens ?? 240;
  const temperature = params.temperature ?? 0.15;
  const traceModel = resolveTraceModelDescriptor(
    params.modelAdapter,
    params.activeModelId,
    true,
    temperature,
    maxOutputTokens
  );

  let groundingRetryUsed = false;
  const agent = new WorkflowAgent(bundle.ir, {
    modelAdapter: params.modelAdapter,
    actionProtocol: 'tagged_envelope',
    defaults: {
      maxSteps: 6,
      maxModelRetries: 1,
      generationParams: {
        maxTokens: maxOutputTokens,
        temperature,
        frequencyPenalty: 0.2,
        presencePenalty: 0.15,
      },
      modelOutputValidators: {
        ExplainMatches: (output) => {
          const err = validateGroundedSynthesisOutput(
            output,
            params.chunks,
            !groundingRetryUsed
          );
          if (err && err.startsWith('Your answer did not reference')) {
            groundingRetryUsed = true;
          }
          return err;
        },
      },
      signal: params.signal,
    },
    trace: {
      profile: 'audit',
      provenance: bundle.provenance,
      model: traceModel,
      safePathAliases: ['$workspace'],
    },
  });

  const inputs: Record<string, unknown> = {
    query: params.query,
    synthesisPrompt: params.synthesisPrompt,
    primaryIdentifiers: params.chunks.slice(0, 6).map((c) => c.identifier),
  };

  try {
    for await (const event of agent.stream(inputs)) {
      yield event;
    }
  } finally {
    const rec = agent.lastTraceRecorder;
    if (rec instanceof TraceRecorder && rec.archiveBytes) {
      params.onTraceCaptured?.(rec.archiveBytes);
    }
  }
}
