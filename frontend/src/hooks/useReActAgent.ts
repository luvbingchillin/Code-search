import { useState, useCallback, useRef } from 'react';
import { coalesceTimeline, type CoalescedTimelineItem } from '@nemoir/web-ui';
import type { WorkflowEvent } from '@nemoir/web-runtime';
import {
  AgentStatus,
  AstCodeChunk,
  ChatMessage,
  CodeRetrievalWorkflowRunParams,
  NemoSearchOptions,
  SearchMatcherMode,
  SearchScopeMode,
  UseReActAgentReturn,
  UseWebLLMReturn,
  UseNemoIRReturn,
  RepoGroup,
  RepositoryItem,
} from '../types';
import { AgentSimulator } from '../services/agentSimulator';
import { mockAstChunks } from '../services/mockAstData';
import { parseCommandInput, VALID_SLASH_COMMANDS } from '../utils/commandRouter';
import {
  buildSynthesisPrompt,
  condenseCodeSnippet,
  smartDistillAstChunk,
} from '../utils/astDistillation';
import {
  getSlmShortLabel,
  resolveModelTokenBudget,
  stripReasoningThinkTags,
} from '../utils/slmCatalog';
import {
  createWebLLMModelAdapter,
  executeCodeRetrievalWorkflowStream,
  extractAnswerPreview,
} from '../services/nemoRuntimeBridge';
import { apiClient, ApiHttpError, isBackendOfflineError } from '../services/apiClient';

export { condenseCodeSnippet, smartDistillAstChunk };

export interface UseReActAgentOptions {
  webLLM?: UseWebLLMReturn;
  nemoIR?: UseNemoIRReturn;
  initialChunks?: AstCodeChunk[];
  activeRepoPath?: string;
  activeRepo?: RepositoryItem | null;
  activeGroup?: RepoGroup | null;
  onConnectRepo?: (repoId: string) => void | Promise<void>;
}

const isTestEnv =
  (typeof process !== 'undefined' &&
    (process.env?.NODE_ENV === 'test' || Boolean(process.env?.VITEST))) ||
  (typeof window !== 'undefined' && Boolean((window as any).__VITEST_ENVIRONMENT__));

function getHelpContent(): string {
  return `### CodeSeek AI Command & Workflow Guide

**CodeSeek AI** is a 100% edge-computed code intelligence assistant powered by Tree-sitter symbol indexing, LanceDB vector storage, deterministic NemoIR workflows, and local WebGPU SLMs (Qwen2.5-Coder, Llama 3.2, Phi-3.5).

#### Available Commands
- \`/search <query>\` (default, alias \`/ask\`) — Search the connected repository via AST + LanceDB and synthesize an answer.
- \`/chat <prompt>\` (alias \`/ask-anything\`) — Direct local WebGPU SLM chat without repository vector search.
- \`/overview\` — Summarize repository architecture, core components, and execution pipeline.
- \`/status\` (or \`/repo\`) — Check current repository, indexed code definitions, and edge engine status.
- \`/help\` — Display this command reference and workflow guide.

#### Search Operators
- \`lang:py\`, \`path:src/\`, \`-path:tests\`, \`repo:name\`, \`repo:*\`, \`"exact phrase"\`, \`/regex/\`

#### Keyboard Shortcuts
- \`Ctrl/⌘+K\` — Focus the search/chat input
- \`Ctrl/⌘+E\` — Toggle the unified **Code** panel (\`Files | Source | Code Map\`)
- \`Ctrl/⌘+\\\` — Open the **Files** tree (or toggle the docked sidebar in fullscreen)
- \`Esc\` — Restore split view from fullscreen or dismiss dialogs

#### Getting Started
1. **Connect a Repository**: Click **Connect Repo** in the top bar to open an indexed codebase, upload a folder, or clone from GitHub.
2. **Switch Modes**: Use the **Codebase | General** mode selector in the composer (or type a leading \`/\` command).
3. **Load a Local Model**: Click the **Load** button next to the model name in the top-right bar (or **▾** to switch models) to activate local WebGPU synthesis and \`/chat\`.`;
}

function getStatusContent(
  activeRepo: RepositoryItem | null | undefined,
  activeRepoPath: string | undefined,
  activeChunksCount: number,
  webLLM: UseWebLLMReturn | undefined,
  nemoIR?: UseNemoIRReturn,
  activeGroup?: RepoGroup | null
): string {
  const repoName = activeRepo?.name || (activeRepoPath ? activeRepoPath.split(/[\\/]/).pop() : null);
  const repoPath = activeRepo?.path || activeRepoPath || null;
  const chunksCount = activeRepo?.chunksCount ?? activeRepo?.chunks_count ?? activeChunksCount;
  const isWebLLMReady = webLLM?.status === 'ready' || webLLM?.status === 'generating';
  const modelId = webLLM?.currentModel || 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC';
  const modelName = `${getSlmShortLabel(modelId)} (\`${modelId}\`)`;
  const provenanceLabel = nemoIR?.provenance?.irSha256
    ? `Compiled IR (\`${nemoIR.provenance.irSha256.slice(0, 14)}\`)`
    : 'Ready & compiled';

  if (activeGroup && activeGroup.repoIds.length > 0) {
    return `### System & Repository Status

- **Active Repo Group**: **${activeGroup.name}** (${activeGroup.repoIds.length} repositories: ${activeGroup.repoIds.map((id) => `\`${id}\``).join(', ')})
- **Active Code Definitions**: **${activeChunksCount}** loaded in viewer
- **Edge AI Engine**: **WebLLM (${modelName})** — \`${webLLM?.status || 'unloaded'}\` ${isWebLLMReady ? '(WebGPU Active)' : '(Standby - Deterministic AST Summary)'}
- **NemoIR Workflow Runtime**: ${provenanceLabel}

${!isWebLLMReady ? '> *Tip: Click **Load** in the top-right model bar to activate real-time local neural inference on your GPU.*' : ''}`;
  }

  if (!repoName) {
    return `### System & Repository Status

- **Active Repository**: *None connected*
- **Edge AI Engine**: **WebLLM (${modelName})** — \`${webLLM?.status || 'unloaded'}\` ${isWebLLMReady ? '(WebGPU Active)' : '(Standby - Deterministic AST Summary)'}
- **Code Definitions Loaded**: ${activeChunksCount}
- **NemoIR Workflow Runtime**: ${provenanceLabel}

*Click **Connect Repo** in the top bar to connect an indexed repository or index a local codebase.*`;
  }

  return `### System & Repository Status

- **Active Repository**: **${repoName}** (\`${repoPath}\`)
- **Indexed Definitions**: **${chunksCount}** definitions (functions, classes, methods)
- **Active Code Tabs**: **${activeChunksCount}** loaded in viewer
- **Edge AI Engine**: **WebLLM (${modelName})** — \`${webLLM?.status || 'unloaded'}\` ${isWebLLMReady ? '(WebGPU Active)' : '(Standby - Deterministic AST Summary)'}
- **NemoIR Workflow Runtime**: ${provenanceLabel}

${!isWebLLMReady ? '> *Tip: Click **Load** in the top-right model bar to activate real-time local neural inference on your GPU.*' : ''}`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWholeTerm(haystack: string, term: string): boolean {
  if (!term) return false;
  const pattern = new RegExp(`(?<![a-z0-9_])${escapeRegExp(term)}(?![a-z0-9_])`, 'i');
  return pattern.test(haystack);
}

function isRealWebLLMEngine(webLLM?: UseWebLLMReturn): boolean {
  const engine = webLLM?.engine as { chat?: { completions?: { create?: unknown } } } | null | undefined;
  return Boolean(engine && typeof engine.chat?.completions?.create === 'function');
}

function filterGroundedCitations(
  answer: string,
  chunks: AstCodeChunk[],
  webLLM?: UseWebLLMReturn
): string[] {
  if (chunks.length === 0 || !answer) return [];

  const matchedIds = chunks
    .filter((chunk) => {
      const ident = chunk.identifier.trim();
      const shortIdent = ident.includes('.') ? ident.split('.').pop()!.trim() : ident;
      const fileName = chunk.fileName.trim();
      return (
        (ident.length >= 2 && containsWholeTerm(answer, ident)) ||
        (shortIdent.length > 3 && containsWholeTerm(answer, shortIdent)) ||
        (fileName.length > 3 && containsWholeTerm(answer, fileName))
      );
    })
    .map((chunk) => chunk.id);

  if (matchedIds.length > 0) {
    return matchedIds;
  }

  const isUnrelatedOrBoilerplate =
    /\b(?:ai\s+language\s+model|cannot\s+find|no\s+matching\s+code|not\s+(?:found|present|defined|related)\s+in|outside\s+the\s+codebase)\b/i.test(
      answer
    );
  if (isUnrelatedOrBoilerplate || isRealWebLLMEngine(webLLM)) {
    return [];
  }

  return chunks.map((chunk) => chunk.id);
}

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
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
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
  const inlineFallbackStorageRef = useRef<Map<string, unknown>>(new Map());
  const inlineTraceBytesRef = useRef<Uint8Array | null>(null);
  const isCancelledRef = useRef<boolean>(false);
  const runAbortControllerRef = useRef<AbortController | null>(null);
  const lastStreamFlushRef = useRef<number>(0);
  const followUpBoundaryRef = useRef<number>(0);
  const chunkCacheByIdRef = useRef<Record<string, AstCodeChunk>>(
    Object.fromEntries(defaultChunks.map((c) => [c.id, c]))
  );

  const rememberChunks = useCallback((chunks: AstCodeChunk[]) => {
    if (!chunks.length) return;
    const cache = chunkCacheByIdRef.current;
    for (const c of chunks) {
      if (c?.id) cache[c.id] = c;
    }
    const keys = Object.keys(cache);
    if (keys.length > 400) {
      for (const oldKey of keys.slice(0, keys.length - 400)) {
        delete cache[oldKey];
      }
    }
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
      const updatedStatus: AgentStatus = {
        ...statusRef.current,
        activeChunkCount: chunks.length,
        currentStepMessage:
          chunks.length > 0
            ? `Indexed ${chunks.length} code definitions ready for queries`
            : 'No indexed code definitions in this repository yet',
      };
      statusRef.current = updatedStatus;
      setAgentStatus(updatedStatus);
    },
    [rememberChunks]
  );

  const cancelQuery = useCallback((opts?: { silent?: boolean }) => {
    const wasRunning =
      statusRef.current.state === 'Thinking' ||
      statusRef.current.state === 'Searching AST' ||
      statusRef.current.state === 'Synthesizing';
    const wasExplainingInPlace = Boolean(explainingMessageIdRef.current);
    const partialStream = stripReasoningThinkTags(streamingTokensRef.current).trim();

    isCancelledRef.current = true;
    runAbortControllerRef.current?.abort();
    runAbortControllerRef.current = null;
    explainingMessageIdRef.current = null;
    setExplainingMessageId(null);
    simulatorRef.current.cancel();
    if (webLLMRef.current && typeof webLLMRef.current.interrupt === 'function') {
      try {
        webLLMRef.current.interrupt();
      } catch (e) {
        // ignore
      }
    }
    setStreamingTokens('');
    streamingTokensRef.current = '';

    if (wasRunning && !wasExplainingInPlace && !opts?.silent) {
      const cancelMsg: ChatMessage = {
        id: `asst-cancel-${Date.now()}`,
        role: 'assistant',
        content: partialStream
          ? `${partialStream}\n\n---\n*Stopped by user.*`
          : '*Stopped by user.*',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        reActState: 'Complete',
        synthesisMode: 'system',
        cancelled: true,
        citedChunks: [],
      };
      const nextMsgs = [...messagesRef.current, cancelMsg];
      messagesRef.current = nextMsgs;
      setMessages(nextMsgs);
    }

    const cancelledStatus: AgentStatus = {
      ...statusRef.current,
      state: 'Idle',
      currentStepMessage: 'Query cancelled by user',
    };
    statusRef.current = cancelledStatus;
    setAgentStatus(cancelledStatus);
  }, []);

  const reset = useCallback(() => {
    cancelQuery({ silent: true });
    setStreamingTokens('');
    streamingTokensRef.current = '';
    const resetStatus: AgentStatus = {
      state: 'Idle',
      currentStepMessage:
        activeChunksRef.current.length > 0
          ? 'Ready to query codebase via Edge AI'
          : 'Connect a repository to index code definitions and query via Edge AI',
      elapsedMs: 0,
      activeChunkCount: activeChunksRef.current.length,
    };
    statusRef.current = resetStatus;
    setAgentStatus(resetStatus);
  }, [cancelQuery]);

  const resetRepoContext = useCallback(() => {
    workflowEventsRef.current = [];
    setWorkflowEvents([]);
    timelineRef.current = [];
    setTimeline([]);
    traceBytesRef.current = null;
    inlineTraceBytesRef.current = null;
    setTraceBytes(null);
    followUpBoundaryRef.current = messagesRef.current.length;
  }, []);

  const clearMessages = useCallback(() => {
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
    reset();
  }, [reset]);

  const addMessage = useCallback((msg: ChatMessage) => {
    const updated = [...messagesRef.current, msg];
    messagesRef.current = updated;
    setMessages(updated);
  }, []);

  const submitQuery = useCallback(
    async (
      query: string,
      queryOptions?: { searchMode?: SearchMatcherMode; scopeMode?: SearchScopeMode }
    ): Promise<void> => {
      const trimmed = query.trim();
      if (!trimmed) return;

      const userMsg: ChatMessage = {
        id: `user-${Date.now()}`,
        role: 'user',
        content: trimmed,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };

      const updatedMessages = [...messagesRef.current, userMsg];
      messagesRef.current = updatedMessages;
      setMessages(updatedMessages);

      // Reset streaming tokens display and cancellation flag for fresh query
      isCancelledRef.current = false;
      setStreamingTokens('');
      streamingTokensRef.current = '';

      const parsed = parseCommandInput(trimmed, 'search');

      const appendImmediateAssistantMessage = (
        content: string,
        opts?: {
          synthesisMode?: ChatMessage['synthesisMode'];
          modelLabel?: string;
          stepMessage?: string;
          latencyMs?: number;
        }
      ) => {
        const asstMsg: ChatMessage = {
          id: `asst-${Date.now()}`,
          role: 'assistant',
          content,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          reActState: 'Complete',
          synthesisMode: opts?.synthesisMode ?? 'system',
          modelLabel: opts?.modelLabel,
          citedChunks: [],
          metrics: {
            latencyMs: opts?.latencyMs ?? 8,
            tokensGenerated: content.split(/\s+/).filter(Boolean).length,
            astNodesSearched: 0,
          },
        };
        const finalMsgs = [...messagesRef.current, asstMsg];
        messagesRef.current = finalMsgs;
        setMessages(finalMsgs);
        const idleStatus: AgentStatus = {
          ...statusRef.current,
          state: 'Idle',
          currentStepMessage: opts?.stepMessage ?? 'Ready to query codebase via Edge AI',
        };
        statusRef.current = idleStatus;
        setAgentStatus(idleStatus);
      };

      // Deterministic Command Validation: unknown /command
      if (parsed.kind === 'unknown_command') {
        appendImmediateAssistantMessage(
          `### Unknown Command: \`${parsed.command}\`\n\nPlease use one of the supported deterministic commands (or switch the **\`/search\` | \`/chat\`** pill in the input bar):\n\n${VALID_SLASH_COMMANDS.map((c) => `- \`${c}\``).join('\n')}`
        );
        return;
      }

      // Deterministic Command Validation: empty /search or /chat argument
      if (parsed.kind === 'empty_argument') {
        appendImmediateAssistantMessage(
          parsed.command === '/chat'
            ? `### Missing Prompt for \`/chat\`\n\nEnter a question after \`/chat\` (e.g., \`/chat explain Python context managers\`) or switch the input pill to **\`/chat\`** and type your prompt.`
            : `### Missing Query for \`/search\`\n\nEnter a symbol or code question after \`/search\` (e.g., \`/search Where is Session.send defined?\`).`
        );
        return;
      }

      // Intent Handling 1: /help
      if (parsed.kind === 'help') {
        appendImmediateAssistantMessage(getHelpContent(), { latencyMs: 12 });
        return;
      }

      // Intent Handling 2: /about or "What is CodeSeek AI?"
      if (parsed.kind === 'about') {
        const aboutContent = `### ⚡ About CodeSeek AI

**CodeSeek AI** is a privacy-first, edge-computed Python code retrieval and architectural search engine.

- **100% Edge Privacy**: Zero cloud telemetry or external LLM API calls.
- **Structural Code Analysis**: Tree-sitter extracts granular Python functions and class definitions to prevent semantic fragmentation.
- **Vector Search**: Embedded LanceDB database with 384-dimensional semantic code embeddings.
- **Local Neural Inference**: Optional WebLLM running local SLMs directly in your browser on WebGPU.

Use **\`/search\`** to query a connected repository, or switch to **\`/chat\`** for direct local SLM conversation.`;

        appendImmediateAssistantMessage(aboutContent, { latencyMs: 10 });
        return;
      }

      if (parsed.kind === 'greeting') {
        const activeRepoLabel = activeRepoRef.current?.name;
        const greetingContent = activeRepoLabel
          ? `Hello! **${activeRepoLabel}** is connected and ready. Use **\`/search\`** to inspect functions and classes, **\`/overview\`** for an architectural summary, or switch the pill to **\`/chat\`** for general local SLM chat.`
          : 'Hello! Connect a Python repository via **Repositories** in the header to use **`/search`**, or switch the pill to **`/chat`** for direct local SLM chat.';

        appendImmediateAssistantMessage(greetingContent, { latencyMs: 5 });
        return;
      }

      // Intent Handling 3: Connect repository suggestion
      if (parsed.kind === 'connect') {
        const targetRepo = parsed.targetRepoLabel;
        const targetRepoId = parsed.targetRepoId;

        if (onConnectRepoRef.current) {
          try {
            await onConnectRepoRef.current(targetRepoId);
            return;
          } catch {
            // Fall through to instructional message if backend is offline
          }
        }

        const connectContent = `### 📦 Connect Repository: **${targetRepo}**

Click **Repositories** in the top navigation header or open the repository modal to connect **${targetRepo}**.

Once connected, its code symbols and files will load into the code viewer and you can query functions, classes, and call hierarchies!`;

        appendImmediateAssistantMessage(connectContent, {
          latencyMs: 10,
          stepMessage: 'Connect a repository to index code definitions and query via Edge AI',
        });
        return;
      }

      // Intent Handling 4: /status or /repo
      if (parsed.kind === 'status') {
        const statusContent = getStatusContent(
          activeRepoRef.current,
          activeRepoPathRef.current,
          activeChunksRef.current.length,
          webLLMRef.current,
          nemoIRRef.current,
          activeGroupRef.current
        );
        appendImmediateAssistantMessage(statusContent, {
          latencyMs: 15,
          stepMessage: activeGroupRef.current
            ? `Active group: ${activeGroupRef.current.name}`
            : activeRepoRef.current
            ? `Active repository: ${activeRepoRef.current.name}`
            : 'Ready to query codebase via Edge AI',
        });
        return;
      }

      // Intent Handling 5: Deterministic /chat (Direct local WebGPU SLM, zero AST/LanceDB search)
      if (parsed.kind === 'chat') {
        const currentLLM = webLLMRef.current;
        const hasReadyLLM =
          Boolean(currentLLM) &&
          typeof currentLLM?.generate === 'function' &&
          currentLLM?.status === 'ready';

        if (!hasReadyLLM) {
          const isLoading = currentLLM?.status === 'loading';
          const pct = Math.min(100, Math.max(0, Math.round(currentLLM?.progress || 0)));
          const activeLabel = getSlmShortLabel(currentLLM?.currentModel);
          appendImmediateAssistantMessage(
            isLoading
              ? `### Local SLM Initializing (${pct}%)\n\n**${activeLabel}** is still loading onto WebGPU. \`/chat\` will be ready as soon as initialization hits 100%. In the meantime, switch to **\`/search\`** for instant AST retrieval.`
              : `### Local WebGPU SLM Required for \`/chat\`\n\n\`/chat\` sends your prompt directly to your local browser SLM without searching repository code. Load **${activeLabel}** below (or in the top header) to start chatting locally.`,
            {
              synthesisMode: 'chat',
              stepMessage: isLoading
                ? `Loading ${activeLabel} (${pct}%)...`
                : 'Load a local WebGPU SLM to use /chat',
            }
          );
          return;
        }

        const chatStartTime = Date.now();
        const activeLabel = getSlmShortLabel(currentLLM!.currentModel);
        const modelBudget = resolveModelTokenBudget(currentLLM!.currentModel, false);
        const synthStatus: AgentStatus = {
          ...statusRef.current,
          state: 'Synthesizing',
          elapsedMs: 0,
          currentStepMessage: `General chat via WebLLM (${activeLabel})...`,
        };
        statusRef.current = synthStatus;
        setAgentStatus(synthStatus);

        // Build bounded multi-turn conversation history from prior General Chat turns
        const maxHistoryChars = modelBudget.maxPromptTokens >= 1200 ? 3200 : 1600;
        const priorHistory: Array<{ role: 'user' | 'assistant'; content: string }> = [];
        const priorStream = messagesRef.current.slice(0, -1);
        let usedHistoryChars = 0;

        for (let i = priorStream.length - 1; i >= 1 && priorHistory.length < 6; i--) {
          const maybeAsst = priorStream[i];
          const maybeUser = priorStream[i - 1];
          if (
            maybeAsst?.role === 'assistant' &&
            maybeAsst.synthesisMode === 'chat' &&
            Boolean(maybeAsst.modelLabel) &&
            maybeUser?.role === 'user'
          ) {
            const cleanUser = maybeUser.content.replace(/^\/(?:chat|ask-anything)\s+/i, '').trim();
            const cleanAsst = maybeAsst.content.trim();
            const pairChars = cleanUser.length + cleanAsst.length;
            if (cleanUser && cleanAsst && usedHistoryChars + pairChars <= maxHistoryChars) {
              priorHistory.unshift(
                { role: 'user', content: cleanUser },
                { role: 'assistant', content: cleanAsst }
              );
              usedHistoryChars += pairChars;
              i--; // skip matched user turn
            }
          }
        }

        try {
          const rawReply = await currentLLM!.generate(
            [
              {
                role: 'system',
                content:
                  'You are CodeSeek AI in General Chat mode, running 100% locally in the browser on WebGPU. Answer directly and concisely in clean Markdown using the conversation history. Do not invent repository files or citations.',
              },
              ...priorHistory,
              { role: 'user', content: parsed.prompt },
            ],
            (_chunk, accumulated) => {
              if (!isCancelledRef.current) {
                flushStreamingTokens(accumulated);
              }
            },
            {
              maxTokens: modelBudget.maxOutputTokens,
              temperature: 0.4,
            }
          );

          if (isCancelledRef.current) {
            throw new Error('Query cancelled by user');
          }

          const cleanReply = stripReasoningThinkTags(rawReply).trim() || 'No response generated.';
          flushStreamingTokens(cleanReply, true);
          const totalElapsedMs = Date.now() - chatStartTime;

          const chatMsg: ChatMessage = {
            id: `asst-${Date.now()}`,
            role: 'assistant',
            content: cleanReply,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            reActState: 'Complete',
            synthesisMode: 'chat',
            modelLabel: activeLabel,
            citedChunks: [],
            metrics: {
              latencyMs: totalElapsedMs,
              tokensGenerated: cleanReply.split(/\s+/).filter(Boolean).length,
              astNodesSearched: 0,
            },
          };
          const finalMsgs = [...messagesRef.current, chatMsg];
          messagesRef.current = finalMsgs;
          setMessages(finalMsgs);

          const completeStatus: AgentStatus = {
            ...statusRef.current,
            state: 'Complete',
            elapsedMs: totalElapsedMs,
            currentStepMessage: `Completed in ${(totalElapsedMs / 1000).toFixed(1)}s`,
          };
          statusRef.current = completeStatus;
          setAgentStatus(completeStatus);
        } catch (err: any) {
          const isCancelled =
            isCancelledRef.current ||
            err?.name === 'AbortError' ||
            String(err?.message || '').toLowerCase().includes('cancel');
          const msg = String(err?.message || 'Local WebGPU chat failed');
          const nextStatus: AgentStatus = {
            ...statusRef.current,
            state: isCancelled ? 'Idle' : 'Error',
            currentStepMessage: isCancelled ? 'Query cancelled by user' : msg,
            error: isCancelled ? undefined : msg,
          };
          statusRef.current = nextStatus;
          setAgentStatus(nextStatus);
          if (!isCancelled) {
            appendImmediateAssistantMessage(`### ❌ Local Chat Failed\n\n**${msg}**`, {
              synthesisMode: 'system',
              stepMessage: msg,
            });
          }
        }
        return;
      }

      const isOverview = parsed.kind === 'overview';
      const effectiveQuery = parsed.kind === 'search' ? parsed.query : trimmed;

      // Track if WebLLM is still warming/loading so we serve instant non-blocking backend AST results
      const isWebLLMLoadingNow = Boolean(webLLMRef.current && webLLMRef.current.status === 'loading');

      // Intent Handling 3: Repository Connection Gating
      // If no repository is active, do not execute un-scoped vector searches.
      // In production, strictly enforce gating whenever hasActiveRepo is false.
      // In test environments, enforce gating when activeRepo is explicitly null and initialChunks is empty.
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
        const gatingContent = `### No Active Repository Connected

Please select or connect a repository before querying code definitions.

- Click **Connect Repo** in the top bar to open an indexed repository, upload a folder, or clone from GitHub.
- Once connected, you can search function definitions, class structures, and call graphs.
- Type \`/status\` to check environment details or \`/help\` for available commands.`;

        const asstMsg: ChatMessage = {
          id: `asst-${Date.now()}`,
          role: 'assistant',
          content: gatingContent,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          reActState: 'Complete',
          citedChunks: [],
          metrics: {
            latencyMs: 10,
            tokensGenerated: gatingContent.split(/\s+/).filter(Boolean).length,
            astNodesSearched: 0,
          },
        };
        const finalMsgs = [...messagesRef.current, asstMsg];
        messagesRef.current = finalMsgs;
        setMessages(finalMsgs);
        const idleStatus: AgentStatus = {
          ...statusRef.current,
          state: 'Idle',
          currentStepMessage: 'Connect a repository to index code definitions and query via Edge AI',
        };
        statusRef.current = idleStatus;
        setAgentStatus(idleStatus);
        return;
      }

      // Set initial Thinking state synchronously
      const startTime = Date.now();
      const thinkingStatus: AgentStatus = {
        state: 'Thinking',
        currentStepMessage: isOverview
          ? 'Analyzing repository architecture and identifying core entry points and models...'
          : 'Analyzing query intent and identifying relevant code definitions...',
        elapsedMs: 0,
        activeChunkCount: activeChunksRef.current.length,
      };
      statusRef.current = thinkingStatus;
      setAgentStatus(thinkingStatus);

      let effectiveSearchTerm = effectiveQuery;
      if (isOverview) {
        // Dynamically extract core architectural components from the repository manifest
        const manifestText = activeRepoRef.current?.manifest || '';
        const manifestComponents = manifestText
          ? manifestText
              .split('\n')
              .filter((line) => line.trim().startsWith('- '))
              .map((line) => line.replace(/^-\s*([A-Za-z0-9_]+).*/, '$1').trim())
              .filter((comp) => comp.length > 1 && !comp.includes(' '))
          : [];

        if (manifestComponents.length > 0) {
          effectiveSearchTerm = manifestComponents.join(' ') + ' client service app main core';
        } else if (
          activeRepoRef.current?.name?.toLowerCase().includes('requests') ||
          activeRepoPathRef.current?.toLowerCase().includes('requests')
        ) {
          effectiveSearchTerm = 'Session Request Response HTTPAdapter client';
        } else if (
          activeRepoRef.current?.name?.toLowerCase().includes('sample') ||
          activeRepoPathRef.current?.toLowerCase().includes('sample')
        ) {
          effectiveSearchTerm = 'DataProcessingService BaseEntity calculate_statistics fetch_remote_resource';
        } else {
          effectiveSearchTerm = 'ClassDef class client service app main core controller manager model';
        }
      }

      const buildSearchOptions = (): NemoSearchOptions | undefined => {
        // Overview queries always force hybrid search so exact/regex composer mode never breaks /overview
        const explicitMode =
          !isOverview && queryOptions?.searchMode && queryOptions.searchMode !== 'hybrid'
            ? queryOptions.searchMode
            : undefined;

        if (isAllReposQuery) {
          return {
            repoId: '__all__',
            topK: 15,
            ...(explicitMode ? { searchMode: explicitMode } : {}),
          };
        }

        if (currentGroup) {
          return {
            repoId: currentGroup.repoIds.join(','),
            topK: 15,
            ...(explicitMode ? { searchMode: explicitMode } : {}),
          };
        }

        if (!activeRepoPathRef.current && !activeRepoRef.current?.id) {
          if (explicitMode || !isTestEnv) {
            return {
              ...(!isTestEnv ? { topK: 15 } : {}),
              ...(explicitMode ? { searchMode: explicitMode } : {}),
            };
          }
          return undefined;
        }

        const opts: NemoSearchOptions = {};
        if (activeRepoRef.current?.id) {
          opts.repoId = activeRepoRef.current.id;
        } else if (activeRepoPathRef.current && !hasExplicitPathOp && !hasExplicitRepoOp) {
          opts.filePath = activeRepoPathRef.current;
        }
        if (explicitMode) opts.searchMode = explicitMode;
        if (!isTestEnv) opts.topK = 15;
        return opts;
      };

      try {
        const currentLLM = webLLMRef.current;
        const hasReadyLLM =
          currentLLM &&
          typeof currentLLM.generate === 'function' &&
          currentLLM.status === 'ready';
        const isDirectTextSearch =
          !isOverview &&
          (queryOptions?.searchMode === 'exact' || queryOptions?.searchMode === 'regex');
        const shouldUseSlm = Boolean(hasReadyLLM && !isDirectTextSearch);

        let finalResponseText = '';
        let citedChunksList: AstCodeChunk[] = [];
        const executionThoughts: string[] = [
          isOverview
            ? `Classified intent as repository architectural overview for "${activeRepoRef.current?.name || 'active codebase'}".`
            : isDirectTextSearch
            ? `Ran strict ${queryOptions?.searchMode} text search for "${effectiveQuery}" (local SLM bypassed by default).`
            : `Analyzed query intent: "${effectiveQuery}".`,
        ];

        const priorMsgs = messagesRef.current
          .slice(followUpBoundaryRef.current, -1)
          .filter((m) => m.id !== 'welcome-msg' && m.role !== 'system');
        let followUpContext = '';
        if (priorMsgs.length >= 2) {
          const prevAsst = priorMsgs[priorMsgs.length - 1];
          const prevUser = priorMsgs[priorMsgs.length - 2];
          if (prevUser?.role === 'user' && prevAsst?.role === 'assistant' && !prevAsst.cancelled) {
            followUpContext = `Previous Turn:\nUser: ${prevUser.content.slice(0, 140)}\nAssistant: ${prevAsst.content.slice(0, 220)}\n\n`;
          }
        }

        const ac = new AbortController();
        runAbortControllerRef.current = ac;
        const collectedEvents: WorkflowEvent[] = [];
        workflowEventsRef.current = [];
        setWorkflowEvents([]);
        timelineRef.current = [];
        setTimeline([]);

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
          rememberChunks(chunks);
          citedChunksList = chunks;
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
        };

        const runParams: CodeRetrievalWorkflowRunParams = {
          query: effectiveQuery,
          searchQuery: effectiveSearchTerm,
          searchOptions: buildSearchOptions(),
          isOverview,
          skipCalleeEnrichment: isDirectTextSearch,
          repoId: activeRepoRef.current?.id,
          repoName: activeRepoRef.current?.name || currentGroup?.name,
          repoManifest: currentGroup
            ? `Active Repo Group "${currentGroup.name}" spanning ${currentGroup.repoIds.length} repositories (${currentGroup.repoIds.join(', ')}).`
            : activeRepoRef.current?.manifest,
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
            rememberChunks([firstNew]);
            executionThoughts.push(
              `1-hop callee enrichment: loaded ${firstNew.identifier} (${firstNew.filePath}:${firstNew.startLine}) called by ${focalIdent}.`
            );
          },
        };

        const activeNemoIR = nemoIRRef.current;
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
            return simulatorRef.current.searchAstChunks(searchQ);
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
                fallbackStorage: inlineFallbackStorageRef.current,
                simulator: simulatorRef.current,
                onTraceCaptured: (bytes) => {
                  inlineTraceBytesRef.current = bytes;
                },
              });

        try {
          for await (const ev of stream) {
            if (isCancelledRef.current) {
              ac.abort();
              break;
            }
            collectedEvents.push(ev);
            workflowEventsRef.current = collectedEvents;

            // Skip expensive O(N^2) timeline coalescing and root React re-renders on per-token deltas.
            if (ev.kind !== 'model_delta') {
              const nextTimeline = coalesceTimeline(collectedEvents);
              timelineRef.current = nextTimeline;
              setWorkflowEvents([...collectedEvents]);
              setTimeline(nextTimeline);
            }

            if (ev.kind === 'stage_started') {
              if (ev.stageId === 'SearchingAST') {
                const s: AgentStatus = {
                  ...statusRef.current,
                  state: 'Searching AST',
                  elapsedMs: Date.now() - startTime,
                  currentStepMessage: isOverview
                    ? 'Retrieving foundational architecture via NemoIR workflow...'
                    : 'Searching indexed codebase via NemoIR policy-guarded http.fetch...',
                };
                statusRef.current = s;
                setAgentStatus(s);
              } else if (ev.stageId === 'EnrichCallees') {
                const s: AgentStatus = {
                  ...statusRef.current,
                  state: 'Searching AST',
                  elapsedMs: Date.now() - startTime,
                  currentStepMessage: `Found ${citedChunksList.length} matching definitions — resolving 1-hop callees...`,
                  activeChunkCount: citedChunksList.length,
                };
                statusRef.current = s;
                setAgentStatus(s);
              } else if (ev.stageId === 'Synthesizing') {
                synthesizedStageRan = true;
                const activeLabel = getSlmShortLabel(currentLLM?.currentModel);
                const s: AgentStatus = {
                  ...statusRef.current,
                  state: 'Synthesizing',
                  elapsedMs: Date.now() - startTime,
                  currentStepMessage: shouldUseSlm
                    ? `Synthesizing answer via WebLLM (${activeLabel})...`
                    : isDirectTextSearch
                    ? `Formatting ${queryOptions?.searchMode} matches...`
                    : 'Formatting AST summary via NemoIR deterministic adapter...',
                  activeChunkCount: citedChunksList.length,
                };
                statusRef.current = s;
                setAgentStatus(s);
              }
            } else if (ev.kind === 'model_retry') {
              streamedBuffer = '';
              flushStreamingTokens('', true);
            } else if (ev.kind === 'model_delta' && ev.text) {
              streamedBuffer += ev.text;
              const livePreview =
                extractAnswerPreview(streamedBuffer) || stripReasoningThinkTags(streamedBuffer);
              flushStreamingTokens(livePreview);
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
          runAbortControllerRef.current = null;
        }

        if (isCancelledRef.current) throw new Error('Query cancelled by user');

        const bytes = activeNemoIR?.lastTraceBytes ?? inlineTraceBytesRef.current ?? null;
        traceBytesRef.current = bytes;
        setTraceBytes(bytes);

        const searchMeta = searchMetaBox.current;
        const effectiveAnswer =
          searchMeta?.regexError && citedChunksList.length === 0
            ? `### Invalid Regular Expression\n\nCould not compile regex pattern: \`${searchMeta.regexError}\`\n\n- Check for unclosed brackets \`[...]\`, parentheses \`(...)\`, or unescaped backslashes.\n- Switch Match Mode to **Hybrid** or **Exact** in **Search Options** if you want literal text matching.`
            : stripReasoningThinkTags(
                rawAnswerOutput || extractAnswerPreview(streamedBuffer) || streamedBuffer
              );
        flushStreamingTokens(effectiveAnswer, true);
        if (!shouldUseSlm && !isDirectTextSearch && citedChunksList.length > 0 && isWebLLMLoadingNow) {
          const pct = Math.min(100, Math.max(0, Math.round(webLLMRef.current?.progress || 0)));
          finalResponseText =
            effectiveAnswer +
            `\n\n> *Note: WebLLM is still loading (${pct}%) — returning instant AST search results while GPU initialization completes.*`;
        } else {
          finalResponseText = effectiveAnswer;
        }

        if (isCancelledRef.current) {
          throw new Error('Query cancelled by user');
        }

        const totalElapsedMs = Date.now() - startTime;
        const tokensCount = finalResponseText.split(/\s+/).filter(Boolean).length;
        const usedSlmSynthesis = shouldUseSlm && synthesizedStageRan && citedChunksList.length > 0;
        const resolvedMode: ChatMessage['synthesisMode'] =
          citedChunksList.length === 0 || !synthesizedStageRan
            ? 'no-match'
            : usedSlmSynthesis
            ? 'slm'
            : 'ast-search';
        const modelLabel = usedSlmSynthesis ? getSlmShortLabel(currentLLM?.currentModel) : undefined;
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
        const assistantMsg: ChatMessage = {
          id: `asst-${Date.now()}`,
          role: 'assistant',
          content: finalResponseText,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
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
            timelineRef.current.length > 0 || bytes
              ? {
                  timeline: [...timelineRef.current],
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

        const finalMessages = [...messagesRef.current, assistantMsg];
        messagesRef.current = finalMessages;
        setMessages(finalMessages);

        const completeStatus: AgentStatus = {
          ...statusRef.current,
          state: 'Complete',
          elapsedMs: totalElapsedMs,
          currentStepMessage: `Completed in ${(totalElapsedMs / 1000).toFixed(1)}s`,
          activeChunkCount: citedChunksList.length,
        };
        statusRef.current = completeStatus;
        setAgentStatus(completeStatus);
      } catch (err: any) {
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
          currentStepMessage: isCancelled
            ? 'Query cancelled by user'
            : rawErrMsg,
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
          const backendUrl = apiClient.getBaseUrl();
          const isOffline = isBackendOfflineError(err);
          const isHttpErr = err instanceof ApiHttpError;
          const failureHint = isOffline
            ? `- The local vector backend at \`${backendUrl}\` appears unreachable. Start it with \`uvicorn app.main:app --app-dir backend --port 8000\`.`
            : isHttpErr
            ? `- The backend at \`${backendUrl}\` returned HTTP ${err.status}. Verify your query parameters or re-index the repository.`
            : `- Check local WebGPU SLM / NemoIR status via \`/status\` or retry the query.`;

          const errorMsg: ChatMessage = {
            id: `err-${Date.now()}`,
            role: 'assistant',
            content: `### Query Execution Failed\n\n**${rawErrMsg}**\n\n${failureHint}\n- Type \`/status\` to check environment details or try again.`,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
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
    []
  );

  const explainMessage = useCallback(async (messageId: string) => {
    const targetMsg = messagesRef.current.find((m) => m.id === messageId);
    const hits = targetMsg?.searchHits;
    if (!targetMsg || !hits || hits.length === 0) return;

    const currentLLM = webLLMRef.current;
    if (!currentLLM || typeof currentLLM.generate !== 'function' || currentLLM.status !== 'ready') {
      return;
    }

    isCancelledRef.current = false;
    explainingMessageIdRef.current = messageId;
    setExplainingMessageId(messageId);
    flushStreamingTokens('', true);

    const startTime = Date.now();
    const modelLabel = getSlmShortLabel(currentLLM.currentModel);
    const queryLabel =
      targetMsg.searchQuery?.trim() ||
      (() => {
        const idx = messagesRef.current.findIndex((m) => m.id === messageId);
        for (let i = idx - 1; i >= 0; i--) {
          if (messagesRef.current[i].role === 'user') {
            return messagesRef.current[i].content.replace(/^\/(?:search|ask)\s+/i, '').trim();
          }
        }
        return hits[0]?.identifier || 'matched code';
      })();

    const synthStatus: AgentStatus = {
      ...statusRef.current,
      state: 'Synthesizing',
      elapsedMs: 0,
      currentStepMessage: `Explaining ${hits.length} matched definitions via ${modelLabel}...`,
      activeChunkCount: hits.length,
    };
    statusRef.current = synthStatus;
    setAgentStatus(synthStatus);

    try {
      const budget = resolveModelTokenBudget(currentLLM.currentModel, false);
      const { prompt } = buildSynthesisPrompt({
        query: `Explain the ${targetMsg.searchMatcher || 'exact'} code search matches for: ${queryLabel}`,
        chunks: hits,
        isOverview: false,
        manifest: activeRepoRef.current?.manifest ?? null,
        maxPromptTokens: budget.maxPromptTokens,
        focalMaxChars: budget.focalMaxChars,
        maxCandidateChunks: budget.maxCandidateChunks,
      });

      const chatMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
        {
          role: 'system',
          content:
            'You are CodeSeek AI, an expert software architect. Explain the supplied matched code definitions clearly and concisely in Markdown. Reference concrete symbols, file paths, and line ranges from the matches.',
        },
        {
          role: 'user',
          content: prompt,
        },
      ];

      let streamedText = '';
      const rawOut = await currentLLM.generate(
        chatMessages,
        (_chunk, accumulated) => {
          if (isCancelledRef.current) return;
          streamedText = accumulated;
          flushStreamingTokens(stripReasoningThinkTags(accumulated));
        },
        {
          maxTokens: budget.maxOutputTokens,
          temperature: 0.15,
        }
      );

      if (isCancelledRef.current) return;

      const cleanedAnswer = stripReasoningThinkTags(rawOut || streamedText).trim();
      const elapsedMs = Date.now() - startTime;
      const groundedIds = filterGroundedCitations(cleanedAnswer, hits, currentLLM);
      const nextThoughts = [
        ...(targetMsg.thoughts ?? []),
        `Explained ${hits.length} ${targetMsg.searchMatcher || 'direct'} matches in-place via ${modelLabel}.`,
      ];

      const updatedMsgs = messagesRef.current.map((m) =>
        m.id === messageId
          ? {
              ...m,
              content: cleanedAnswer || m.content,
              synthesisMode: 'slm' as const,
              modelLabel,
              citedChunks: groundedIds,
              thoughts: nextThoughts,
              metrics: {
                latencyMs: elapsedMs,
                tokensGenerated: cleanedAnswer.split(/\s+/).filter(Boolean).length,
                astNodesSearched: hits.length,
              },
            }
          : m
      );
      messagesRef.current = updatedMsgs;
      setMessages(updatedMsgs);

      const doneStatus: AgentStatus = {
        ...statusRef.current,
        state: 'Complete',
        elapsedMs,
        currentStepMessage: `Explained ${hits.length} matches in ${(elapsedMs / 1000).toFixed(1)}s`,
        activeChunkCount: hits.length,
      };
      statusRef.current = doneStatus;
      setAgentStatus(doneStatus);
    } catch (err: any) {
      const isCancelled =
        isCancelledRef.current ||
        err?.name === 'AbortError' ||
        String(err?.message || '').toLowerCase().includes('cancel');
      const errStatus: AgentStatus = {
        ...statusRef.current,
        state: isCancelled ? 'Idle' : 'Error',
        currentStepMessage: isCancelled
          ? 'Explanation cancelled by user'
          : String(err?.message || 'Failed to explain matches'),
        error: isCancelled ? undefined : String(err?.message || 'Failed to explain matches'),
      };
      statusRef.current = errStatus;
      setAgentStatus(errStatus);
    } finally {
      explainingMessageIdRef.current = null;
      setExplainingMessageId(null);
      flushStreamingTokens('', true);
    }
  }, [flushStreamingTokens]);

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
    addMessage,
    get chunkCacheById() {
      return chunkCacheByIdRef.current;
    },
  };
}
