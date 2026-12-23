import { coalesceTimeline, type CoalescedTimelineItem } from '@nemoir/web-ui';
import type { WorkflowEvent } from '@nemoir/web-runtime';
import {
  AgentStatus,
  AstCodeChunk,
  ChatMessage,
  CodeRetrievalWorkflowRunParams,
  NemoSearchOptions,
  RepoGroup,
  RepositoryItem,
  SearchMatcherMode,
  SearchScopeMode,
  UseNemoIRReturn,
  UseWebLLMReturn,
} from '../../types';
import { AgentSimulator } from '../../services/agentSimulator';
import {
  createWebLLMModelAdapter,
  executeCodeRetrievalWorkflowStream,
  extractAnswerPreview,
} from '../../services/nemoRuntimeBridge';
import {
  getSlmShortLabel,
  resolveModelTokenBudget,
  stripReasoningThinkTags,
} from '../../utils/slmCatalog';
import { formatClockTimestamp } from './agentFormatters';
import { filterGroundedCitations } from './citationGrounding';

export interface CodeSearchWorkflowRunnerParams {
  effectiveQuery: string;
  effectiveSearchTerm: string;
  searchOptions: NemoSearchOptions | undefined;
  isOverview: boolean;
  isAllReposQuery: boolean;
  isTestEnv: boolean;
  queryOptions?: { searchMode?: SearchMatcherMode; scopeMode?: SearchScopeMode };
  activeRepo: RepositoryItem | null | undefined;
  currentGroup: RepoGroup | null;
  followUpContext: string;
  currentLLM: UseWebLLMReturn | undefined;
  activeNemoIR: UseNemoIRReturn | undefined;
  simulator: AgentSimulator;
  startTime: number;
  getCurrentStatus: () => AgentStatus;
  isCancelled: () => boolean;
  onAbortController: (ac: AbortController | null) => void;
  onStatus: (status: AgentStatus) => void;
  onChunksResolved: (chunks: AstCodeChunk[]) => void;
  onRememberChunks: (chunks: AstCodeChunk[]) => void;
  onStreamTokens: (accumulated: string, force?: boolean) => void;
  onWorkflowEvents: (
    events: WorkflowEvent[],
    timeline: readonly CoalescedTimelineItem[]
  ) => void;
  onTraceBytes: (bytes: Uint8Array | null) => void;
  onInlineTraceBytes: (bytes: Uint8Array) => void;
  getInlineTraceBytes: () => Uint8Array | null;
  getTimelineSnapshot: () => readonly CoalescedTimelineItem[];
}

export interface CodeSearchWorkflowResult {
  assistantMessage: ChatMessage;
  completeStatus: AgentStatus;
}

export async function runCodeSearchWorkflow({
  effectiveQuery,
  effectiveSearchTerm,
  searchOptions,
  isOverview,
  isAllReposQuery,
  isTestEnv,
  queryOptions,
  activeRepo,
  currentGroup,
  followUpContext,
  currentLLM,
  activeNemoIR,
  simulator,
  startTime,
  getCurrentStatus,
  isCancelled,
  onAbortController,
  onStatus,
  onChunksResolved,
  onRememberChunks,
  onStreamTokens,
  onWorkflowEvents,
  onTraceBytes,
  onInlineTraceBytes,
  getInlineTraceBytes,
  getTimelineSnapshot,
}: CodeSearchWorkflowRunnerParams): Promise<CodeSearchWorkflowResult> {
  const isWebLLMLoadingNow = Boolean(currentLLM && currentLLM.status === 'loading');
  const hasReadyLLM =
    Boolean(currentLLM) &&
    typeof currentLLM?.generate === 'function' &&
    currentLLM?.status === 'ready';
  const isDirectTextSearch =
    !isOverview &&
    (queryOptions?.searchMode === 'exact' || queryOptions?.searchMode === 'regex');
  const shouldUseSlm = Boolean(hasReadyLLM && !isDirectTextSearch);

  let citedChunksList: AstCodeChunk[] = [];
  const executionThoughts: string[] = [
    isOverview
      ? `Classified intent as repository architectural overview for "${activeRepo?.name || 'active codebase'}".`
      : isDirectTextSearch
      ? `Ran strict ${queryOptions?.searchMode} text search for "${effectiveQuery}" (local SLM bypassed by default).`
      : `Analyzed query intent: "${effectiveQuery}".`,
  ];

  const ac = new AbortController();
  onAbortController(ac);
  const collectedEvents: WorkflowEvent[] = [];
  onWorkflowEvents([], []);

  const modelBudget = resolveModelTokenBudget(currentLLM?.currentModel, isOverview);
  const modelAdapter = shouldUseSlm ? createWebLLMModelAdapter(currentLLM!) : undefined;
  let rawAnswerOutput = '';
  let streamedBuffer = '';
  let synthesizedStageRan = false;
  const searchMetaBox: {
    current: {
      totalResults: number;
      latencyMs: number;
      appliedOperators?: Record<string, unknown> | null;
      regexError?: string | null;
    } | null;
  } = { current: null };

  const syncChunks = (chunks: AstCodeChunk[]) => {
    citedChunksList = chunks;
    onChunksResolved(chunks);
  };

  const runParams: CodeRetrievalWorkflowRunParams = {
    query: effectiveQuery,
    searchQuery: effectiveSearchTerm,
    searchOptions,
    isOverview,
    skipCalleeEnrichment: isDirectTextSearch,
    repoId: activeRepo?.id,
    repoName: activeRepo?.name || currentGroup?.name,
    repoManifest: currentGroup
      ? `Active Repo Group "${currentGroup.name}" spanning ${currentGroup.repoIds.length} repositories (${currentGroup.repoIds.join(', ')}).`
      : activeRepo?.manifest,
    followUpContext,
    maxPromptTokens: modelBudget.maxPromptTokens,
    maxOutputTokens: modelBudget.maxOutputTokens,
    focalMaxChars: modelBudget.focalMaxChars,
    maxCandidateChunks: modelBudget.maxCandidateChunks,
    temperature: 0.15,
    activeModelId: currentLLM?.currentModel ?? null,
    modelAdapter,
    signal: ac.signal,
    onChunksResolved: syncChunks,
    onSearchMetadata: (meta) => {
      searchMetaBox.current = meta;
    },
    onCalleeLoaded: (firstNew, focalIdent) => {
      onRememberChunks([firstNew]);
      executionThoughts.push(
        `1-hop callee enrichment: loaded ${firstNew.identifier} (${firstNew.filePath}:${firstNew.startLine}) called by ${focalIdent}.`
      );
    },
  };

  const inlineSearchAstChunks = async (
    searchQ: string,
    searchOpts?: NemoSearchOptions
  ): Promise<AstCodeChunk[]> => {
    if (activeNemoIR && typeof activeNemoIR.searchAstChunks === 'function') {
      return searchOpts
        ? activeNemoIR.searchAstChunks(searchQ, searchOpts)
        : activeNemoIR.searchAstChunks(searchQ);
    }
    if (isTestEnv) {
      return simulator.searchAstChunks(searchQ);
    }
    throw new Error(
      'Local backend (localhost:8000) is required for AST search. Start Uvicorn with: uvicorn app.main:app --app-dir backend --port 8000'
    );
  };

  const inlineLookupEntity = async (
    name: string,
    lookupOpts?: { repoId?: string }
  ): Promise<AstCodeChunk[]> => {
    if (activeNemoIR && typeof activeNemoIR.lookupEntity === 'function') {
      return (await activeNemoIR.lookupEntity(name, lookupOpts)) ?? [];
    }
    return [];
  };

  const stream =
    activeNemoIR && typeof activeNemoIR.runWorkflowStream === 'function'
      ? activeNemoIR.runWorkflowStream(runParams)
      : executeCodeRetrievalWorkflowStream(runParams, {
          searchAstChunks: inlineSearchAstChunks,
          searchAstChunksDetailed: activeNemoIR?.searchAstChunksDetailed,
          lookupEntity: inlineLookupEntity,
          simulator,
          onTraceCaptured: onInlineTraceBytes,
        });

  try {
    for await (const ev of stream) {
      if (isCancelled()) {
        ac.abort();
        break;
      }
      collectedEvents.push(ev);

      // Skip expensive O(N^2) timeline coalescing and root React re-renders on per-token deltas.
      if (ev.kind !== 'model_delta') {
        const nextTimeline = coalesceTimeline(collectedEvents);
        onWorkflowEvents([...collectedEvents], nextTimeline);
      }

      if (ev.kind === 'stage_started') {
        if (ev.stageId === 'SearchingAST') {
          onStatus({
            ...getCurrentStatus(),
            state: 'Searching AST',
            elapsedMs: Date.now() - startTime,
            currentStepMessage: isOverview
              ? 'Loading repository architecture overview...'
              : 'Searching indexed code definitions locally...',
          });
        } else if (ev.stageId === 'EnrichCallees') {
          onStatus({
            ...getCurrentStatus(),
            state: 'Searching AST',
            elapsedMs: Date.now() - startTime,
            currentStepMessage: `Found ${citedChunksList.length} matching definitions — resolving 1-hop callees...`,
            activeChunkCount: citedChunksList.length,
          });
        } else if (ev.stageId === 'Synthesizing') {
          synthesizedStageRan = true;
          const activeLabel =
            currentLLM?.providerLabel || getSlmShortLabel(currentLLM?.currentModel);
          const isExternal = currentLLM?.providerKind === 'external';
          onStatus({
            ...getCurrentStatus(),
            state: 'Synthesizing',
            elapsedMs: Date.now() - startTime,
            currentStepMessage: shouldUseSlm
              ? isExternal
                ? `Synthesizing answer via ${activeLabel}...`
                : `Synthesizing answer via WebLLM (${activeLabel})...`
              : isDirectTextSearch
              ? `Formatting ${queryOptions?.searchMode} matches...`
              : 'Formatting matching code definitions...',
            activeChunkCount: citedChunksList.length,
          });
        }
      } else if (ev.kind === 'model_retry') {
        streamedBuffer = '';
        onStreamTokens('', true);
      } else if (ev.kind === 'model_delta' && ev.text) {
        streamedBuffer += ev.text;
        const livePreview =
          extractAnswerPreview(streamedBuffer) || stripReasoningThinkTags(streamedBuffer);
        onStreamTokens(livePreview);
      } else if (ev.kind === 'run_failed') {
        throw new Error(ev.error || 'NemoIR workflow execution failed');
      } else if (ev.kind === 'run_completed' && ev.result && typeof ev.result === 'object') {
        const out = (ev.result as { output?: { answer?: unknown } }).output;
        if (typeof out?.answer === 'string') {
          rawAnswerOutput = stripReasoningThinkTags(out.answer);
        }
      }
    }
  } finally {
    onAbortController(null);
  }

  if (isCancelled()) throw new Error('Query cancelled by user');

  const bytes = activeNemoIR?.lastTraceBytes ?? getInlineTraceBytes() ?? null;
  onTraceBytes(bytes);

  const searchMeta = searchMetaBox.current;
  const effectiveAnswer =
    searchMeta?.regexError && citedChunksList.length === 0
      ? `### Invalid Regular Expression\n\nCould not compile regex pattern: \`${searchMeta.regexError}\`\n\n- Check for unclosed brackets \`[...]\`, parentheses \`(...)\`, or unescaped backslashes.\n- Switch Match Mode to **Hybrid** or **Exact** in **Search Options** if you want literal text matching.`
      : stripReasoningThinkTags(
          rawAnswerOutput || extractAnswerPreview(streamedBuffer) || streamedBuffer
        );
  onStreamTokens(effectiveAnswer, true);

  let finalResponseText = effectiveAnswer;
  if (!shouldUseSlm && !isDirectTextSearch && citedChunksList.length > 0 && isWebLLMLoadingNow) {
    const pct = Math.min(100, Math.max(0, Math.round(currentLLM?.progress || 0)));
    finalResponseText =
      effectiveAnswer +
      `\n\n> *Note: WebLLM is still loading (${pct}%) — returning instant AST search results while GPU initialization completes.*`;
  }

  if (isCancelled()) throw new Error('Query cancelled by user');

  const totalElapsedMs = Date.now() - startTime;
  const tokensCount = finalResponseText.split(/\s+/).filter(Boolean).length;
  const usedSlmSynthesis = shouldUseSlm && synthesizedStageRan && citedChunksList.length > 0;
  const resolvedMode: ChatMessage['synthesisMode'] =
    citedChunksList.length === 0 || !synthesizedStageRan
      ? 'no-match'
      : usedSlmSynthesis
      ? 'slm'
      : 'ast-search';
  const modelLabel = usedSlmSynthesis
    ? currentLLM?.providerLabel || getSlmShortLabel(currentLLM?.currentModel)
    : undefined;
  const groundedCitedIds = filterGroundedCitations(
    finalResponseText,
    citedChunksList,
    shouldUseSlm ? currentLLM : undefined
  );
  if (citedChunksList.length > 0) {
    executionThoughts.push(
      groundedCitedIds.length > 0
        ? `Retrieved ${citedChunksList.length} matching code definitions (${groundedCitedIds.length} cited).`
        : `Searched ${citedChunksList.length} candidate definitions (none directly matched answer).`
    );
  }

  const timelineSnap = getTimelineSnapshot();
  const assistantMessage: ChatMessage = {
    id: `asst-${Date.now()}`,
    role: 'assistant',
    content: finalResponseText,
    timestamp: formatClockTimestamp(),
    reActState: 'Complete',
    synthesisMode: resolvedMode,
    modelLabel,
    citedChunks: groundedCitedIds,
    searchHits: citedChunksList.length > 0 ? citedChunksList.slice(0, 15) : undefined,
    searchQuery: effectiveQuery,
    searchMatcher: isOverview ? 'hybrid' : queryOptions?.searchMode ?? 'hybrid',
    searchScope: isAllReposQuery ? 'all' : currentGroup ? 'group' : 'active',
    searchGroupName: !isAllReposQuery && currentGroup ? currentGroup.name : undefined,
    totalResults: searchMeta?.totalResults,
    appliedOperators: searchMeta?.appliedOperators ?? null,
    regexError: searchMeta?.regexError ?? null,
    traceSnapshot:
      timelineSnap.length > 0 || bytes
        ? {
            timeline: [...timelineSnap],
            traceBytes: bytes,
            provenance: activeNemoIR?.provenance ?? null,
          }
        : undefined,
    thoughts: executionThoughts.length > 0 ? executionThoughts : undefined,
    metrics: {
      latencyMs: totalElapsedMs,
      tokensGenerated: tokensCount,
      astNodesSearched: citedChunksList.length,
    },
  };

  const completeStatus: AgentStatus = {
    ...getCurrentStatus(),
    state: 'Complete',
    elapsedMs: totalElapsedMs,
    currentStepMessage: `Completed in ${(totalElapsedMs / 1000).toFixed(1)}s`,
    activeChunkCount: citedChunksList.length,
  };

  return { assistantMessage, completeStatus };
}
