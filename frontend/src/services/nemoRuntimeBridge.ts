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
import {
  AstCodeChunk,
  CodeRetrievalWorkflowRunParams,
  NemoSearchOptions,
  SearchAstResult,
  UseWebLLMReturn,
} from '../types';
import { apiClient } from './apiClient';
import { AgentSimulator } from './agentSimulator';
import {
  compileCodeRetrievalWorkflow,
  computeWorkflowProvenance,
} from './nemoCompiler';
import { buildSynthesisPrompt } from '../utils/astDistillation';
import { stripReasoningThinkTags } from '../utils/slmCatalog';
import { PYTHON_BUILTINS } from '../components/viewer/ASTMetadataInspector';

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

let cachedCompiledBundle: CompiledWorkflowBundle | null = null;
let pendingCompilePromise: Promise<CompiledWorkflowBundle> | null = null;

export async function prepareCodeRetrievalWorkflow(): Promise<CompiledWorkflowBundle> {
  if (cachedCompiledBundle) {
    return cachedCompiledBundle;
  }
  if (pendingCompilePromise) {
    return pendingCompilePromise;
  }
  pendingCompilePromise = (async () => {
    const compileResult = await compileCodeRetrievalWorkflow();
    if (!compileResult.ok || !compileResult.ir) {
      const firstErr = compileResult.diagnostics?.[0]?.message || 'NemoIR compilation failed';
      throw new Error(firstErr);
    }
    const validatedIr = decodeWorkflowIr(compileResult.ir);
    const provenance = await computeWorkflowProvenance(compileResult);
    cachedCompiledBundle = {
      ir: validatedIr,
      provenance,
      compilerVersion: compileResult.compilerVersion,
      irVersion: compileResult.irVersion,
    };
    return cachedCompiledBundle;
  })();

  try {
    return await pendingCompilePromise;
  } finally {
    pendingCompilePromise = null;
  }
}

export function buildEmptyFallbackMarkdown(query: string): string {
  return `### No Matching Code Definitions Found for "${query}"<!-- No Matching AST Nodes Found -->\n\nNo indexed functions, classes, or code blocks in the active repository matched your search query.\n\n- Try searching for broader terms or exact symbol names (e.g., \`send\`, \`Request\`, \`Calculator\`).\n- Open the **Files** drawer to browse indexed files and definitions.\n- Type \`/status\` to verify the active repository and indexed chunk count.`;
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
      const synthesisPrompt = String(ctxObj['EnrichCallees.synthesisPrompt'] ?? '');
      const ids = Array.isArray(ctxObj['EnrichCallees.primaryIdentifiers'])
        ? (ctxObj['EnrichCallees.primaryIdentifiers'] as string[])
        : [];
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
 * Qwen/Llama/Phi receive clean unescaped Python code + direct question instead
 * of parsing escaped `\n` strings inside JSON metadata, while preserving
 * `outputSchema` (xgrammar) and any appended retry feedback messages.
 */
export function unwrapWebLLMSynthesisRequest(request: ModelRequest): ModelRequest {
  if (request.stageId !== 'Synthesizing') {
    return request;
  }
  const { synthesisPrompt } = buildReadableSynthesisInput(request);
  if (!synthesisPrompt) {
    return request;
  }

  const systemMsg = {
    role: 'system',
    content:
      'You are CodeSeek AI, an expert Python software architect. Answer the User Question directly in clean Markdown using ONLY the supplied codebase AST nodes and manifest. Cite concrete class names, functions, file paths, and line ranges. Return a single JSON object {"answer": "<your markdown explanation>"}. Never write meta-commentary such as "The provided Python AST context describes...".',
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
  const trimmed = stripReasoningThinkTags(rawText).trim();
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
 * so the trace terminal remains readable even under xgrammar JSON-constrained decoding,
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

export function createCodeSeekWorkflowTools(options: {
  params: CodeRetrievalWorkflowRunParams;
  state: WorkflowRunMutableState;
  searchAstChunks: (query: string, opts?: NemoSearchOptions) => Promise<AstCodeChunk[]>;
  searchAstChunksDetailed?: (
    query: string,
    opts?: NemoSearchOptions
  ) => Promise<SearchAstResult>;
  lookupEntity: (name: string, options?: { repoId?: string }) => Promise<AstCodeChunk[]>;
  fallbackStorage: Map<string, unknown>;
}): Tool[] {
  const { params, state, searchAstChunks, searchAstChunksDetailed, lookupEntity, fallbackStorage } =
    options;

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

      if (url.endsWith('/api/v1/search')) {
        const effectiveSearchQuery = params.searchQuery || params.query;
        const matched =
          (params.searchOptions
            ? await searchAstChunks(effectiveSearchQuery, params.searchOptions)
            : await searchAstChunks(effectiveSearchQuery)) ?? [];
        const lastMeta = apiClient.getLastSearchMetadata();
        const totalResults = lastMeta?.totalResults ?? matched.length;
        if (lastMeta) {
          params.onSearchMetadata?.(lastMeta);
        }

        state.resolvedChunks = matched;
        state.citedChunks = state.resolvedChunks;
        params.onChunksResolved?.(state.resolvedChunks);

        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          headers: { 'content-type': 'application/json' },
          body: {
            kind: 'json',
            json: { total_results: totalResults },
          },
          hasResults: state.resolvedChunks.length > 0,
          retrievedCount: state.resolvedChunks.length,
          primaryIdentifier: state.resolvedChunks[0]?.identifier ?? '',
          astContext: state.resolvedChunks
            .slice(0, 4)
            .map((c) => `${c.identifier} (${c.filePath}:${c.startLine}-${c.endLine})`)
            .join(', '),
        };
      }

      if (url.endsWith('/api/v1/entity/enrich')) {
        const enriched: AstCodeChunk[] = [...state.resolvedChunks];
        let addedCount = 0;

        if (!params.isOverview && !params.skipCalleeEnrichment && state.resolvedChunks.length > 0) {
          const focalChunk = state.resolvedChunks[0];
          const focalCalls = focalChunk.calls || [];
          const focalRepoId = focalChunk.repoFullName || params.repoId;
          const existingIds = new Set(enriched.map((c) => c.id));
          const existingIdents = new Set(enriched.map((c) => c.identifier));

          for (const rawCall of focalCalls) {
            if (addedCount >= 2 || ctx.signal?.aborted) break;
            const cleanCall = rawCall.replace(/^self\./, '').trim();
            const baseName = cleanCall.split('.').pop() || cleanCall;
            if (!cleanCall || PYTHON_BUILTINS.has(baseName) || existingIdents.has(cleanCall)) {
              continue;
            }
            try {
              const hits = await lookupEntity(
                cleanCall,
                focalRepoId ? { repoId: focalRepoId } : undefined
              );
              const firstNew = hits?.find((h) => !existingIds.has(h.id));
              if (firstNew) {
                enriched.push(firstNew);
                existingIds.add(firstNew.id);
                existingIdents.add(firstNew.identifier);
                addedCount += 1;
                params.onCalleeLoaded?.(firstNew, focalChunk.identifier);
              }
            } catch {
              // Ignore unresolvable external symbols
            }
          }
        }

        state.resolvedChunks = enriched;
        if (addedCount > 0) {
          params.onChunksResolved?.(enriched);
        }

        let manifest = params.repoManifest ?? null;
        if (params.isOverview && !manifest && params.repoId) {
          try {
            const resp = await apiClient.getRepoManifest(params.repoId);
            if (resp?.manifest) {
              manifest = resp.manifest;
            }
          } catch {
            // Best-effort manifest fetch
          }
        }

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

  const storageWriteTool: Tool = {
    name: 'codeseek_empty_fallback',
    capability: 'browser.storage.write',
    description:
      'Persists the latest zero-match query key safely and produces a structured empty fallback response.',
    inputSchema: {
      key: 'string',
      value: 'json',
    },
    handler: async (args) => {
      const key = String(args.key || 'last_empty_query');
      const value = args.value;
      fallbackStorage.set(key, value);

      if (typeof indexedDB !== 'undefined') {
        try {
          const req = indexedDB.open('nemoir-browser-storage', 1);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains('storage')) {
              db.createObjectStore('storage');
            }
          };
          req.onsuccess = () => {
            try {
              const tx = req.result.transaction('storage', 'readwrite');
              tx.objectStore('storage').put({ v: value }, `CodeRetrievalAgent::${key}`);
            } catch {
              // ignore non-critical persistence failure
            }
          };
        } catch {
          // ignore restricted IndexedDB environments
        }
      }

      return {
        key,
        written: true,
        answer: buildEmptyFallbackMarkdown(params.query),
      };
    },
  };

  return [httpTool, storageWriteTool];
}

export interface CreateAgentRunnerDeps {
  searchAstChunks: (query: string, opts?: NemoSearchOptions) => Promise<AstCodeChunk[]>;
  searchAstChunksDetailed?: (
    query: string,
    opts?: NemoSearchOptions
  ) => Promise<SearchAstResult>;
  lookupEntity: (name: string, options?: { repoId?: string }) => Promise<AstCodeChunk[]>;
  fallbackStorage: Map<string, unknown>;
  simulator: AgentSimulator;
  onBundleReady?: (bundle: CompiledWorkflowBundle) => void;
  onTraceCaptured?: (bytes: Uint8Array) => void;
}

/**
 * Shared execution engine for the compiled `codeRetrieval.nemo` WorkflowAgent.
 * Used both by `useNemoIR` and directly by `useReActAgent` when a unit test supplies
 * a partial mock without `runWorkflowStream`.
 */
export async function* executeCodeRetrievalWorkflowStream(
  params: CodeRetrievalWorkflowRunParams,
  deps: CreateAgentRunnerDeps
): AsyncIterable<WorkflowEvent> {
  const bundle = await prepareCodeRetrievalWorkflow();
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
    fallbackStorage: deps.fallbackStorage,
  });

  const modelAdapter =
    params.modelAdapter ??
    createDeterministicSummaryAdapter(deps.simulator, () => state.resolvedChunks, params.query);

  const traceModel =
    safeModelDescriptor(modelAdapter) ??
    (params.activeModelId
      ? {
          name: params.activeModelId,
          apiMode: params.modelAdapter ? 'webllm-webgpu' : 'deterministic-ast',
          temperature: params.temperature ?? 0.15,
          maxTokens: params.maxOutputTokens ?? (params.isOverview ? 240 : 220),
        }
      : undefined);

  const agent = new WorkflowAgent(bundle.ir, {
    modelAdapter,
    tools,
    actionProtocol: 'tagged_envelope',
    defaults: {
      maxSteps: 16,
      maxModelRetries: 2,
      generationParams: {
        maxTokens: params.maxOutputTokens ?? (params.isOverview ? 240 : 220),
        temperature: params.temperature ?? 0.15,
        frequencyPenalty: 0.2,
        presencePenalty: 0.15,
      },
      modelOutputValidators: {
        Synthesizing: (output) => {
          const answer = typeof output.answer === 'string' ? output.answer.trim() : '';
          if (!answer) {
            return 'Output field "answer" must be a non-empty technical explanation.';
          }
          if (/^\{\s*"type"\s*:\s*"object"/.test(answer)) {
            return 'Do not return the JSON Schema definition; write an actual code explanation.';
          }
          if (
            /^(?:(?:CodeSeek\s+AI|I)\s+(?:is|am)\s+an?\s+AI\s+(?:language\s+)?model|As\s+an\s+AI\s+(?:language\s+)?model)\b/i.test(
              answer
            )
          ) {
            return 'Do not output generic AI model boilerplate. Explain ONLY the retrieved Python classes, functions, file paths, and execution flow, or state clearly if the retrieved code does not answer the question.';
          }
          if (
            /^(?:(?:the\s+)?(?:provided|given)\s+(?:python\s+)?(?:ast\s+)?(?:context|code(?:\s+snippet)?)|(?:the|this)\s+code\s+snippet(?:\s+provided)?)\s+(?:is\s+a\s+python|describes|outlines|provides|summarizes|contains)\b/i.test(
              answer
            )
          ) {
            return 'Do not describe what the prompt or context contains. Explain the actual Python classes, functions, file paths, and execution flow directly.';
          }
          return null;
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
