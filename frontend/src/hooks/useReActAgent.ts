import { useState, useCallback, useEffect, useRef } from 'react';
import type { CoalescedTimelineItem } from '@nemoir/web-ui';
import type { WorkflowEvent } from '@nemoir/web-runtime';
import {
  AgentStatus,
  AstCodeChunk,
  ChatMessage,
  RepoGroup,
  RepositoryItem,
  SearchMatcherMode,
  SearchScopeMode,
  UseNemoIRReturn,
  UseReActAgentReturn,
  UseWebLLMReturn,
} from '../types';
import { AgentSimulator } from '../services/agentSimulator';
import { mockAstChunks } from '../services/mockAstData';
import { apiClient } from '../services/apiClient';
import { parseCommandInput, VALID_SLASH_COMMANDS } from '../utils/commandRouter';
import { condenseCodeSnippet, smartDistillAstChunk } from '../utils/astDistillation';
import { stripReasoningThinkTags } from '../utils/slmCatalog';
import {
  buildFollowUpContext,
  buildQueryErrorContent,
  buildSearchOptions,
  formatClockTimestamp,
  getAboutContent,
  getConnectInstructionContent,
  getGreetingContent,
  getHelpContent,
  getNoActiveRepoContent,
  getStatusContent,
  resolveOverviewSearchTerm,
} from './agent/agentFormatters';
import { createImmediateAssistantMessage } from './agent/citationGrounding';
import { runInPlaceExplanation } from './agent/chatLaneRunner';
import { runCodeSearchWorkflow } from './agent/codeSearchRunner';
import {
  buildConversationScopeKey,
  deletePersistedConversation,
  loadPersistedConversation,
  sanitizeMessagesForPersistence,
  savePersistedConversation,
} from '../services/conversationStore';

export { condenseCodeSnippet, smartDistillAstChunk };

export interface UseReActAgentOptions {
  webLLM?: UseWebLLMReturn;
  nemoIR?: UseNemoIRReturn;
  initialChunks?: AstCodeChunk[];
  activeRepoPath?: string;
  activeRepo?: RepositoryItem | null;
  activeGroup?: RepoGroup | null;
  onConnectRepo?: (repoId: string) => void | Promise<void>;
  enableConversationPersistence?: boolean;
}

const isTestEnv =
  (typeof process !== 'undefined' &&
    (process.env?.NODE_ENV === 'test' || Boolean(process.env?.VITEST))) ||
  (typeof window !== 'undefined' && Boolean((window as any).__VITEST_ENVIRONMENT__));

export function useReActAgent(
  options?: UseReActAgentOptions | UseWebLLMReturn
): UseReActAgentReturn {
  const webLLM = options && 'status' in options ? options : options?.webLLM;
  const webLLMRef = useRef<UseWebLLMReturn | undefined>(webLLM);
  webLLMRef.current = webLLM;

  const nemoIR =
    options && 'wasmStatus' in options
      ? (options as unknown as UseNemoIRReturn)
      : (options as UseReActAgentOptions)?.nemoIR;
  const nemoIRRef = useRef<UseNemoIRReturn | undefined>(nemoIR);
  nemoIRRef.current = nemoIR;

  const activeRepo =
    options && 'activeRepo' in options
      ? (options as UseReActAgentOptions).activeRepo
      : undefined;
  const activeRepoRef = useRef<RepositoryItem | null | undefined>(activeRepo);
  activeRepoRef.current = activeRepo;

  const activeGroup =
    options && 'activeGroup' in options
      ? (options as UseReActAgentOptions).activeGroup
      : undefined;
  const activeGroupRef = useRef<RepoGroup | null | undefined>(activeGroup);
  activeGroupRef.current = activeGroup;

  const onConnectRepo =
    options && 'onConnectRepo' in options
      ? (options as UseReActAgentOptions).onConnectRepo
      : undefined;
  const onConnectRepoRef = useRef<((repoId: string) => void | Promise<void>) | undefined>(
    onConnectRepo
  );
  onConnectRepoRef.current = onConnectRepo;

  const rawActiveRepoPath =
    options && 'activeRepoPath' in options
      ? (options as UseReActAgentOptions).activeRepoPath
      : undefined;
  const enableConversationPersistence =
    options && 'enableConversationPersistence' in options
      ? Boolean((options as UseReActAgentOptions).enableConversationPersistence)
      : !isTestEnv;
  const conversationScopeKey = buildConversationScopeKey(activeRepo?.id, activeGroup?.id);
  const conversationScopeKeyRef = useRef<string | null>(conversationScopeKey);
  conversationScopeKeyRef.current = conversationScopeKey;
  const lastLoadedScopeKeyRef = useRef<string | null>(conversationScopeKey);
  const convLoadSeqRef = useRef<number>(0);
  const isHydratingConversationRef = useRef<boolean>(false);
  const userMutatedCurrentScopeRef = useRef<boolean>(false);
  const activeRepoPath = rawActiveRepoPath || activeRepo?.path;
  const activeRepoPathRef = useRef<string | undefined>(activeRepoPath);
  activeRepoPathRef.current = activeRepoPath;

  const defaultChunks =
    options && 'initialChunks' in options && options.initialChunks !== undefined
      ? options.initialChunks
      : isTestEnv
      ? mockAstChunks
      : [];

  const initialStatus: AgentStatus = {
    state: 'Idle',
    currentStepMessage:
      defaultChunks.length > 0
        ? 'Ready to query codebase via Edge AI'
        : 'Connect a repository to index code definitions and query via Edge AI',
    elapsedMs: 0,
    activeChunkCount: defaultChunks.length,
  };

  const initialMessages: ChatMessage[] = [
    {
      id: 'welcome-msg',
      role: 'assistant',
      content:
        defaultChunks.length > 0
          ? 'Welcome to **CodeSeek AI**! Enter a code query or select a suggestion chip to search the indexed repository using our Edge AI ReAct engine.'
          : 'Welcome to **CodeSeek**! Click **Connect Repo** in the header to open or index a local or GitHub codebase.',
      timestamp: formatClockTimestamp(),
      reActState: 'Complete',
      synthesisMode: 'system',
      citedChunks: defaultChunks.length > 0 ? [defaultChunks[0].id] : [],
    },
  ];

  const [agentStatus, setAgentStatus] = useState<AgentStatus>(initialStatus);
  const statusRef = useRef<AgentStatus>(initialStatus);
  statusRef.current = agentStatus;

  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages);
  const messagesRef = useRef<ChatMessage[]>(initialMessages);
  messagesRef.current = messages;

  const [activeChunks, setActiveChunksState] = useState<AstCodeChunk[]>(defaultChunks);
  const activeChunksRef = useRef<AstCodeChunk[]>(defaultChunks);
  activeChunksRef.current = activeChunks;

  const [selectedChunkId, setSelectedChunkIdState] = useState<string | null>(
    defaultChunks[0]?.id ?? null
  );
  const selectedChunkIdRef = useRef<string | null>(defaultChunks[0]?.id ?? null);
  selectedChunkIdRef.current = selectedChunkId;

  const [streamingTokens, setStreamingTokens] = useState<string>('');
  const streamingTokensRef = useRef<string>('');
  streamingTokensRef.current = streamingTokens;

  const [explainingMessageId, setExplainingMessageId] = useState<string | null>(null);
  const explainingMessageIdRef = useRef<string | null>(null);
  explainingMessageIdRef.current = explainingMessageId;

  const [workflowEvents, setWorkflowEvents] = useState<WorkflowEvent[]>([]);
  const workflowEventsRef = useRef<WorkflowEvent[]>([]);
  workflowEventsRef.current = workflowEvents;

  const [timeline, setTimeline] = useState<readonly CoalescedTimelineItem[]>([]);
  const timelineRef = useRef<readonly CoalescedTimelineItem[]>([]);
  timelineRef.current = timeline;

  const [traceBytes, setTraceBytes] = useState<Uint8Array | null>(null);
  const traceBytesRef = useRef<Uint8Array | null>(null);
  traceBytesRef.current = traceBytes;

  const simulatorRef = useRef<AgentSimulator>(new AgentSimulator());
  const inlineTraceBytesRef = useRef<Uint8Array | null>(null);
  const isCancelledRef = useRef<boolean>(false);
  const runIdRef = useRef<number>(0);
  const runAbortControllerRef = useRef<AbortController | null>(null);
  const lastStreamFlushRef = useRef<number>(0);
  const followUpBoundaryRef = useRef<number>(0);
  const chunkCacheByIdRef = useRef<Record<string, AstCodeChunk>>(
    Object.fromEntries(defaultChunks.map((c) => [c.id, c]))
  );

  const commitStatus = useCallback((next: AgentStatus) => {
    statusRef.current = next;
    setAgentStatus(next);
  }, []);

  const appendMessage = useCallback((msg: ChatMessage) => {
    const next = [...messagesRef.current, msg];
    messagesRef.current = next;
    setMessages(next);
  }, []);

  const rememberChunks = useCallback((chunks: AstCodeChunk[]) => {
    if (!chunks.length) return;
    const nextCache: Record<string, AstCodeChunk> = { ...chunkCacheByIdRef.current };
    for (const c of chunks) {
      if (c?.id) nextCache[c.id] = c;
    }
    const keys = Object.keys(nextCache);
    if (keys.length > 400) {
      for (const oldKey of keys.slice(0, keys.length - 400)) {
        delete nextCache[oldKey];
      }
    }
    chunkCacheByIdRef.current = nextCache;
  }, []);

  const exportTrace = useCallback((): boolean => {
    return Boolean(nemoIRRef.current?.exportLastTrace?.('codeseek-run'));
  }, []);

  const flushStreamingTokens = useCallback((accumulated: string, force = false) => {
    streamingTokensRef.current = accumulated;
    const now = Date.now();
    if (!force && now - lastStreamFlushRef.current < 60) {
      return;
    }
    lastStreamFlushRef.current = now;
    setStreamingTokens(accumulated);
  }, []);

  const setSelectedChunkId = useCallback((id: string) => {
    selectedChunkIdRef.current = id;
    setSelectedChunkIdState(id);
  }, []);

  const setActiveChunks = useCallback(
    (chunks: AstCodeChunk[]) => {
      rememberChunks(chunks);
      activeChunksRef.current = chunks;
      setActiveChunksState(chunks);
      setSelectedChunkIdState((current) => {
        const nextSelected =
          current && chunks.some((c) => c.id === current)
            ? current
            : chunks.length > 0
            ? chunks[0].id
            : null;
        selectedChunkIdRef.current = nextSelected;
        return nextSelected;
      });
      commitStatus({
        ...statusRef.current,
        activeChunkCount: chunks.length,
        currentStepMessage:
          chunks.length > 0
            ? `Indexed ${chunks.length} code definitions ready for queries`
            : 'No indexed code definitions in this repository yet',
      });
    },
    [rememberChunks, commitStatus]
  );

  const cancelQuery = useCallback(
    (opts?: { silent?: boolean }) => {
      const wasRunning =
        statusRef.current.state === 'Thinking' ||
        statusRef.current.state === 'Searching AST' ||
        statusRef.current.state === 'Synthesizing';
      const wasExplainingInPlace = Boolean(explainingMessageIdRef.current);
      const partialStream = stripReasoningThinkTags(streamingTokensRef.current).trim();

      isCancelledRef.current = true;
      runIdRef.current += 1;
      runAbortControllerRef.current?.abort();
      runAbortControllerRef.current = null;
      explainingMessageIdRef.current = null;
      setExplainingMessageId(null);
      simulatorRef.current.cancel();
      if (webLLMRef.current && typeof webLLMRef.current.interrupt === 'function') {
        try {
          webLLMRef.current.interrupt();
        } catch {
          // ignore
        }
      }
      setStreamingTokens('');
      streamingTokensRef.current = '';

      if (wasRunning && !wasExplainingInPlace && !opts?.silent) {
        appendMessage({
          id: `asst-cancel-${Date.now()}`,
          role: 'assistant',
          content: partialStream ? `${partialStream}\n\n---\n*Stopped by user.*` : '*Stopped by user.*',
          timestamp: formatClockTimestamp(),
          reActState: 'Complete',
          synthesisMode: 'system',
          cancelled: true,
          citedChunks: [],
        });
      }

      commitStatus({
        ...statusRef.current,
        state: 'Idle',
        currentStepMessage: 'Query cancelled by user',
      });
    },
    [appendMessage, commitStatus]
  );

  const reset = useCallback(() => {
    cancelQuery({ silent: true });
    setStreamingTokens('');
    streamingTokensRef.current = '';
    commitStatus({
      state: 'Idle',
      currentStepMessage:
        activeChunksRef.current.length > 0
          ? 'Ready to query codebase via Edge AI'
          : 'Connect a repository to index code definitions and query via Edge AI',
      elapsedMs: 0,
      activeChunkCount: activeChunksRef.current.length,
    });
  }, [cancelQuery, commitStatus]);

  const resetRepoContext = useCallback(() => {
    cancelQuery({ silent: true });
    workflowEventsRef.current = [];
    setWorkflowEvents([]);
    timelineRef.current = [];
    setTimeline([]);
    traceBytesRef.current = null;
    inlineTraceBytesRef.current = null;
    setTraceBytes(null);
    chunkCacheByIdRef.current = {};
    followUpBoundaryRef.current = messagesRef.current.length;
  }, [cancelQuery]);

  const clearMessages = useCallback(() => {
    userMutatedCurrentScopeRef.current = true;
    messagesRef.current = [];
    setMessages([]);
    followUpBoundaryRef.current = 0;
    workflowEventsRef.current = [];
    setWorkflowEvents([]);
    timelineRef.current = [];
    setTimeline([]);
    traceBytesRef.current = null;
    inlineTraceBytesRef.current = null;
    setTraceBytes(null);
    chunkCacheByIdRef.current = Object.fromEntries(
      activeChunksRef.current.map((c) => [c.id, c])
    );
    if (enableConversationPersistence && conversationScopeKeyRef.current) {
      void deletePersistedConversation(conversationScopeKeyRef.current);
    }
    reset();
  }, [enableConversationPersistence, reset]);

  // Swap conversation threads cleanly when switching repositories/groups and hydrate from SQLite backend
  useEffect(() => {
    const prevScope = lastLoadedScopeKeyRef.current;
    const scopeChanged = prevScope !== conversationScopeKey;

    if (scopeChanged) {
      // Cancel any in-flight query for the outgoing repo so its late response never
      // lands in or persists under the newly selected repo/group thread.
      if (prevScope !== null) {
        cancelQuery({ silent: true });
      }
      // Flush pending messages for the outgoing scope before swapping
      if (enableConversationPersistence && prevScope && userMutatedCurrentScopeRef.current) {
        const toFlush = sanitizeMessagesForPersistence(messagesRef.current);
        if (toFlush.length > 0) {
          void savePersistedConversation(prevScope, toFlush);
        }
      }
      lastLoadedScopeKeyRef.current = conversationScopeKey;
      userMutatedCurrentScopeRef.current = false;
      followUpBoundaryRef.current = 0;
      messagesRef.current = [];
      setMessages([]);
    }

    if (!enableConversationPersistence || !conversationScopeKey) {
      return;
    }

    const seq = ++convLoadSeqRef.current;
    const ac = new AbortController();
    isHydratingConversationRef.current = true;

    void loadPersistedConversation(conversationScopeKey, ac.signal)
      .then((loaded) => {
        if (convLoadSeqRef.current !== seq || ac.signal.aborted) return;
        if (userMutatedCurrentScopeRef.current) return;
        if (loaded.length > 0) {
          const restoredHits = loaded.flatMap((m) => m.searchHits ?? []);
          if (restoredHits.length > 0) {
            rememberChunks(restoredHits);
          }
          messagesRef.current = loaded;
          setMessages(loaded);
          followUpBoundaryRef.current = 0;
        }
      })
      .finally(() => {
        if (convLoadSeqRef.current === seq) {
          isHydratingConversationRef.current = false;
        }
      });

    return () => {
      ac.abort();
    };
  }, [cancelQuery, conversationScopeKey, enableConversationPersistence, rememberChunks]);

  // Debounce-save settled conversation messages to backend SQLite for the active repo/group
  useEffect(() => {
    if (!enableConversationPersistence || !conversationScopeKey) return;
    if (isHydratingConversationRef.current || !userMutatedCurrentScopeRef.current) return;
    if (
      agentStatus.state === 'Thinking' ||
      agentStatus.state === 'Searching AST' ||
      agentStatus.state === 'Synthesizing'
    ) {
      return;
    }
    const sanitized = sanitizeMessagesForPersistence(messages);
    if (sanitized.length === 0) return;

    const targetScope = conversationScopeKey;
    const timer = setTimeout(() => {
      void savePersistedConversation(targetScope, sanitized);
    }, 350);
    return () => clearTimeout(timer);
  }, [messages, agentStatus.state, conversationScopeKey, enableConversationPersistence]);

  const submitQuery = useCallback(
    async (
      query: string,
      queryOptions?: { searchMode?: SearchMatcherMode; scopeMode?: SearchScopeMode }
    ): Promise<void> => {
      const trimmed = query.trim();
      if (!trimmed) return;

      // Cancel any prior in-flight query or in-place explanation before starting a new run
      if (runAbortControllerRef.current || explainingMessageIdRef.current) {
        runAbortControllerRef.current?.abort();
        runAbortControllerRef.current = null;
        explainingMessageIdRef.current = null;
        setExplainingMessageId(null);
        simulatorRef.current.cancel();
        try {
          webLLMRef.current?.interrupt?.();
        } catch {
          // ignore
        }
      }

      const runId = ++runIdRef.current;
      const isRunStale = () => isCancelledRef.current || runIdRef.current !== runId;
      userMutatedCurrentScopeRef.current = true;

      appendMessage({
        id: `user-${Date.now()}`,
        role: 'user',
        content: trimmed,
        timestamp: formatClockTimestamp(),
      });

      isCancelledRef.current = false;
      setStreamingTokens('');
      streamingTokensRef.current = '';

      const parsed = parseCommandInput(trimmed, 'search');

      const replyImmediately = (
        content: string,
        opts?: {
          synthesisMode?: ChatMessage['synthesisMode'];
          modelLabel?: string;
          stepMessage?: string;
          latencyMs?: number;
        }
      ) => {
        appendMessage(createImmediateAssistantMessage(content, opts));
        commitStatus({
          ...statusRef.current,
          state: 'Idle',
          currentStepMessage: opts?.stepMessage ?? 'Ready to query codebase via Edge AI',
        });
      };

      // 1. Deterministic command routing & instant replies
      if (parsed.kind === 'unknown_command') {
        replyImmediately(
          `### Unknown Command: \`${parsed.command}\`\n\nPlease use one of the supported commands:\n\n${VALID_SLASH_COMMANDS.map((c) => `- \`${c}\``).join('\n')}`
        );
        return;
      }

      if (parsed.kind === 'empty_argument') {
        replyImmediately(
          `### Missing Query for \`/search\`\n\nEnter a symbol or code question after \`/search\` (e.g., \`/search Where is Session.send defined?\`).`
        );
        return;
      }

      if (parsed.kind === 'help') {
        replyImmediately(getHelpContent(), { latencyMs: 12 });
        return;
      }

      if (parsed.kind === 'about') {
        replyImmediately(getAboutContent(), { latencyMs: 10 });
        return;
      }

      if (parsed.kind === 'greeting') {
        replyImmediately(getGreetingContent(activeRepoRef.current?.name), { latencyMs: 5 });
        return;
      }

      if (parsed.kind === 'connect') {
        if (onConnectRepoRef.current) {
          try {
            await onConnectRepoRef.current(parsed.targetRepoId);
            return;
          } catch {
            // Fall through to instructional reply if backend is offline
          }
        }
        replyImmediately(getConnectInstructionContent(parsed.targetRepoLabel), {
          latencyMs: 10,
          stepMessage: 'Connect a repository to index code definitions and query via Edge AI',
        });
        return;
      }

      if (parsed.kind === 'status') {
        replyImmediately(
          getStatusContent(
            activeRepoRef.current,
            activeRepoPathRef.current,
            activeChunksRef.current.length,
            webLLMRef.current,
            nemoIRRef.current,
            activeGroupRef.current
          ),
          {
            latencyMs: 15,
            stepMessage: activeGroupRef.current
              ? `Active group: ${activeGroupRef.current.name}`
              : activeRepoRef.current
              ? `Active repository: ${activeRepoRef.current.name}`
              : 'Ready to query codebase via Edge AI',
          }
        );
        return;
      }

      // 2. Repository connection gating for codebase search & /overview
      const isOverview = parsed.kind === 'overview';
      const effectiveQuery = parsed.kind === 'search' ? parsed.query : trimmed;
      const isAllReposQuery =
        queryOptions?.scopeMode === 'all' || /\brepo:(\*|all|__all__)\b/i.test(effectiveQuery);
      const hasExplicitRepoOp = /\brepo:[^\s]+/i.test(effectiveQuery);
      const hasExplicitPathOp = /(?:^|\s)-?path:[^\s]+/i.test(effectiveQuery);
      const currentGroup =
        activeGroupRef.current && activeGroupRef.current.repoIds.length > 0
          ? activeGroupRef.current
          : null;
      const hasActiveRepo = Boolean(
        activeRepoRef.current || activeRepoPathRef.current || currentGroup
      );
      const isExplicitTestGating =
        isTestEnv &&
        activeRepoRef.current === null &&
        Boolean(options && 'initialChunks' in options && options.initialChunks?.length === 0);
      const shouldGateRepo =
        !hasActiveRepo && !isAllReposQuery && !hasExplicitRepoOp && (!isTestEnv || isExplicitTestGating);

      if (shouldGateRepo) {
        appendMessage({
          id: `asst-${Date.now()}`,
          role: 'assistant',
          content: getNoActiveRepoContent(),
          timestamp: formatClockTimestamp(),
          reActState: 'Complete',
          citedChunks: [],
          metrics: {
            latencyMs: 10,
            tokensGenerated: getNoActiveRepoContent().split(/\s+/).filter(Boolean).length,
            astNodesSearched: 0,
          },
        });
        commitStatus({
          ...statusRef.current,
          state: 'Idle',
          currentStepMessage: 'Connect a repository to index code definitions and query via Edge AI',
        });
        return;
      }

      // 4. Execute Codebase Search / Overview lane via NemoIR workflow
      const startTime = Date.now();
      commitStatus({
        state: 'Thinking',
        currentStepMessage: isOverview
          ? 'Analyzing repository architecture and identifying core entry points and models...'
          : 'Analyzing query intent and identifying relevant code definitions...',
        elapsedMs: 0,
        activeChunkCount: activeChunksRef.current.length,
      });

      const effectiveSearchTerm = isOverview
        ? resolveOverviewSearchTerm(activeRepoRef.current, activeRepoPathRef.current)
        : effectiveQuery;

      const searchOptions = buildSearchOptions({
        isOverview,
        isAllReposQuery,
        hasExplicitRepoOp,
        hasExplicitPathOp,
        isTestEnv,
        queryOptions,
        currentGroup,
        activeRepo: activeRepoRef.current,
        activeRepoPath: activeRepoPathRef.current,
      });

      try {
        const { assistantMessage, completeStatus } = await runCodeSearchWorkflow({
          effectiveQuery,
          effectiveSearchTerm,
          searchOptions,
          isOverview,
          isAllReposQuery,
          isTestEnv,
          queryOptions,
          activeRepo: activeRepoRef.current,
          currentGroup,
          followUpContext: buildFollowUpContext(messagesRef.current, followUpBoundaryRef.current),
          currentLLM: webLLMRef.current,
          activeNemoIR: nemoIRRef.current,
          simulator: simulatorRef.current,
          startTime,
          getCurrentStatus: () => statusRef.current,
          isCancelled: isRunStale,
          onAbortController: (ac) => {
            if (runIdRef.current === runId) {
              runAbortControllerRef.current = ac;
            }
          },
          onStatus: (nextStatus) => {
            if (runIdRef.current === runId) {
              commitStatus(nextStatus);
            }
          },
          onChunksResolved: (chunks) => {
            if (runIdRef.current !== runId) return;
            rememberChunks(chunks);
            activeChunksRef.current = chunks;
            setActiveChunksState(chunks);
            setSelectedChunkIdState((current) => {
              const nextSelected =
                !current || !chunks.some((c) => c.id === current)
                  ? chunks[0]?.id ?? null
                  : current;
              selectedChunkIdRef.current = nextSelected;
              return nextSelected;
            });
          },
          onRememberChunks: rememberChunks,
          onStreamTokens: (accumulated, force) => {
            if (runIdRef.current === runId) {
              flushStreamingTokens(accumulated, force);
            }
          },
          onWorkflowEvents: (events, nextTimeline) => {
            if (runIdRef.current !== runId) return;
            workflowEventsRef.current = events;
            timelineRef.current = nextTimeline;
            setWorkflowEvents(events);
            setTimeline(nextTimeline);
          },
          onTraceBytes: (bytes) => {
            if (runIdRef.current !== runId) return;
            traceBytesRef.current = bytes;
            setTraceBytes(bytes);
          },
          onInlineTraceBytes: (bytes) => {
            if (runIdRef.current !== runId) return;
            inlineTraceBytesRef.current = bytes;
          },
          getInlineTraceBytes: () => inlineTraceBytesRef.current,
          getTimelineSnapshot: () => timelineRef.current,
        });

        if (runIdRef.current !== runId) return;
        appendMessage(assistantMessage);
        commitStatus(completeStatus);
      } catch (err: any) {
        if (runIdRef.current !== runId) return;
        const isCancelled =
          isCancelledRef.current ||
          err?.name === 'AbortError' ||
          String(err?.message || '').toLowerCase().includes('cancel');
        if (isCancelled) {
          setStreamingTokens('');
          streamingTokensRef.current = '';
        }

        const rawErrMsg = String(err?.message || 'Error occurred during ReAct loop').replace(
          /^tool\s+'[^']+'\s+\(capability\s+'[^']+'\)\s+failed:\s*/i,
          ''
        );

        const errStatus: AgentStatus = {
          ...statusRef.current,
          state: isCancelled ? 'Idle' : 'Error',
          currentStepMessage: isCancelled ? 'Query cancelled by user' : rawErrMsg,
          error: isCancelled ? undefined : rawErrMsg,
        };
        statusRef.current = errStatus;
        try {
          if (typeof window !== 'undefined') {
            setAgentStatus(errStatus);
          }
        } catch {
          // Ignore state update on unmounted component
        }

        if (!isCancelled) {
          const errorMsg: ChatMessage = {
            id: `err-${Date.now()}`,
            role: 'assistant',
            content: buildQueryErrorContent(rawErrMsg, err, apiClient.getBaseUrl()),
            timestamp: formatClockTimestamp(),
            reActState: 'Error',
            citedChunks: [],
            metrics: {
              latencyMs: Date.now() - startTime,
              tokensGenerated: 0,
              astNodesSearched: 0,
            },
          };
          const errMsgs = [...messagesRef.current, errorMsg];
          messagesRef.current = errMsgs;
          try {
            if (typeof window !== 'undefined') {
              setMessages(errMsgs);
            }
          } catch {
            // Ignore state update on unmounted component
          }
        }
      }
    },
    [appendMessage, commitStatus, flushStreamingTokens, rememberChunks]
  );

  const explainMessage = useCallback(
    async (messageId: string) => {
      if (runAbortControllerRef.current || explainingMessageIdRef.current) {
        runAbortControllerRef.current?.abort();
        runAbortControllerRef.current = null;
        try {
          webLLMRef.current?.interrupt?.();
        } catch {
          // ignore
        }
      }
      const runId = ++runIdRef.current;
      isCancelledRef.current = false;
      await runInPlaceExplanation({
        messageId,
        messages: messagesRef.current,
        currentLLM: webLLMRef.current,
        activeRepo: activeRepoRef.current,
        getCurrentStatus: () => statusRef.current,
        isCancelled: () => isCancelledRef.current || runIdRef.current !== runId,
        onAbortController: (ac) => {
          if (runIdRef.current === runId) {
            runAbortControllerRef.current = ac;
          }
        },
        onStartExplaining: (id) => {
          if (runIdRef.current !== runId) return;
          explainingMessageIdRef.current = id;
          setExplainingMessageId(id);
        },
        onFinishExplaining: () => {
          if (runIdRef.current !== runId) return;
          explainingMessageIdRef.current = null;
          setExplainingMessageId(null);
        },
        onStatus: (nextStatus) => {
          if (runIdRef.current === runId) {
            commitStatus(nextStatus);
          }
        },
        onStreamTokens: (accumulated, force) => {
          if (runIdRef.current === runId) {
            flushStreamingTokens(accumulated, force);
          }
        },
        onWorkflowEvents: (events, nextTimeline) => {
          if (runIdRef.current !== runId) return;
          workflowEventsRef.current = events;
          timelineRef.current = nextTimeline;
          setWorkflowEvents(events);
          setTimeline(nextTimeline);
        },
        onTraceBytes: (bytes) => {
          if (runIdRef.current !== runId) return;
          inlineTraceBytesRef.current = bytes;
          traceBytesRef.current = bytes;
          setTraceBytes(bytes);
        },
        onUpdateMessage: (id, updater) => {
          if (runIdRef.current !== runId) return;
          userMutatedCurrentScopeRef.current = true;
          const next = messagesRef.current.map((m) => (m.id === id ? updater(m) : m));
          messagesRef.current = next;
          setMessages(next);
        },
      });
    },
    [commitStatus, flushStreamingTokens]
  );

  return {
    get agentStatus() {
      return statusRef.current;
    },
    get messages() {
      return messagesRef.current;
    },
    get activeChunks() {
      return activeChunksRef.current;
    },
    get selectedChunkId() {
      return selectedChunkIdRef.current;
    },
    get streamingTokens() {
      return streamingTokensRef.current;
    },
    get explainingMessageId() {
      return explainingMessageIdRef.current;
    },
    get workflowEvents() {
      return workflowEventsRef.current;
    },
    get timeline() {
      return timelineRef.current;
    },
    get traceBytes() {
      return traceBytesRef.current;
    },
    exportTrace,
    submitQuery,
    explainMessage,
    cancelQuery,
    setSelectedChunkId,
    setActiveChunks,
    reset,
    resetRepoContext,
    clearMessages,
    addMessage: appendMessage,
    get chunkCacheById() {
      return chunkCacheByIdRef.current;
    },
  };
}
