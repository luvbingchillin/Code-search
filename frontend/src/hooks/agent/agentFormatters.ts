import {
  ChatMessage,
  NemoSearchOptions,
  RepoGroup,
  RepositoryItem,
  SearchMatcherMode,
  SearchScopeMode,
  UseNemoIRReturn,
  UseWebLLMReturn,
} from '../../types';
import { ApiHttpError, isBackendOfflineError } from '../../services/apiClient';
import { getSlmShortLabel } from '../../utils/slmCatalog';

export function formatClockTimestamp(): string {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function getHelpContent(): string {
  return `### CodeSeek AI Command & Workflow Guide

**CodeSeek** is a local-first codebase research studio powered by Tree-sitter AST indexing (Python, TypeScript, JavaScript), embedded LanceDB vector search, interactive 2D/3D Code Maps, and local AI (WebGPU SLMs or optional Ollama / OpenAI-compatible models).

#### Available Commands
- \`/search <query>\` (default, alias \`/ask\`) — Search the connected repository via AST + LanceDB and synthesize a grounded answer.
- \`/overview\` — Summarize repository architecture, core components, and execution pipeline.
- \`/status\` (or \`/repo\`) — Check active repository, indexed code definitions, and AI engine status.
- \`/help\` — Display this command reference and workflow guide.

#### Search Operators
- \`lang:py\`, \`lang:ts\`, \`path:src/\`, \`-path:tests\`, \`repo:name\`, \`repo:*\`, \`"exact phrase"\`, \`/regex/\`

#### Keyboard Shortcuts
- \`Ctrl/⌘+K\` — Focus the search input
- \`Ctrl/⌘+E\` — Toggle the unified **Code** panel (\`Files | Source | Code Map | Notes\`)
- \`Ctrl/⌘+\\\` — Open the **Files** tree (or toggle the docked sidebar in fullscreen)
- \`Esc\` — Restore split view from fullscreen or dismiss dialogs

#### Getting Started
1. **Connect a Repository**: Click **Connect Repo** in the top bar to open an indexed codebase, upload a folder, or clone from GitHub — the **2D Map** opens automatically beside your workspace.
2. **Explore & Pin**: Click files on the **2D Map**, trace call chains, or pin key functions and answers into **Notes** to export a human onboarding brief or AI-agent context pack.
3. **Activate AI Synthesis**: Click **Load** in the top-right bar for browser WebGPU, or click **▾** to connect local **Ollama** or an OpenAI-compatible API.`;
}

export function getAboutContent(): string {
  return `### ⚡ About CodeSeek AI

**CodeSeek** is a local-first codebase exploration workbench and AI context compiler.

- **Local-First Retrieval**: Embedded LanceDB + SQLite FTS5 hybrid search with Tree-sitter AST indexing for Python, TypeScript, and JavaScript.
- **Visual Architecture & Tracing**: Interactive **2D Map**, **3D Map**, and 3-column call-chain **Trace** synchronized directly with your search citations.
- **Flexible Local AI**: Runs zero-install SLMs in your browser via WebGPU, or connects optionally to local **Ollama** / OpenAI-compatible models.
- **Exportable Context**: Pin symbols, traces, and answers to export readable onboarding guides or token-efficient AI-agent context packs.

Ask any question about your repository, or type \`/overview\` for an architecture summary.`;
}

export function getGreetingContent(activeRepoName?: string | null): string {
  return activeRepoName
    ? `Hello! **${activeRepoName}** is connected and ready. Ask a question about the codebase, click files in the **2D Map**, or run **\`/overview\`** for an architectural summary.`
    : 'Hello! Click **Connect Repo** in the header to open or index a local or GitHub repository and explore its architecture.';
}

export function getConnectInstructionContent(targetRepo: string): string {
  return `### 📦 Connect Repository: **${targetRepo}**

Click **Repositories** in the top navigation header or open the repository modal to connect **${targetRepo}**.

Once connected, its code symbols and files will load into the code viewer and you can query functions, classes, and call hierarchies!`;
}

export function getNoActiveRepoContent(): string {
  return `### No Active Repository Connected

Please select or connect a repository before querying code definitions.

- Click **Connect Repo** in the top bar to open an indexed repository, upload a folder, or clone from GitHub.
- Once connected, you can search function definitions, class structures, and call graphs.
- Type \`/status\` to check environment details or \`/help\` for available commands.`;
}

export function getStatusContent(
  activeRepo: RepositoryItem | null | undefined,
  activeRepoPath: string | undefined,
  activeChunksCount: number,
  webLLM: UseWebLLMReturn | undefined,
  nemoIR?: UseNemoIRReturn,
  activeGroup?: RepoGroup | null
): string {
  const repoName =
    activeRepo?.name || (activeRepoPath ? activeRepoPath.split(/[\\/]/).pop() : null);
  const repoPath = activeRepo?.path || activeRepoPath || null;
  const chunksCount = activeRepo?.chunksCount ?? activeRepo?.chunks_count ?? activeChunksCount;
  const isWebLLMReady = webLLM?.status === 'ready' || webLLM?.status === 'generating';
  const isExternalProvider = webLLM?.providerKind === 'external';
  const modelId = webLLM?.currentModel || 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC';
  const modelName = isExternalProvider
    ? `${webLLM?.providerLabel || modelId}`
    : `${getSlmShortLabel(modelId)} (\`${modelId}\`)`;
  const engineLine = isExternalProvider
    ? `**External AI Provider (${modelName})** — \`${webLLM?.status || 'ready'}\` (OpenAI-Compatible)`
    : `**WebLLM (${modelName})** — \`${webLLM?.status || 'unloaded'}\` ${isWebLLMReady ? '(WebGPU Active)' : '(Standby - Deterministic AST Summary)'}`;
  const provenanceLabel = nemoIR?.provenance?.irSha256
    ? `Compiled IR (\`${nemoIR.provenance.irSha256.slice(0, 14)}\`)`
    : 'Ready & compiled';

  if (activeGroup && activeGroup.repoIds.length > 0) {
    return `### System & Repository Status

- **Active Repo Group**: **${activeGroup.name}** (${activeGroup.repoIds.length} repositories: ${activeGroup.repoIds.map((id) => `\`${id}\``).join(', ')})
- **Active Code Definitions**: **${activeChunksCount}** loaded in viewer
- **AI Engine**: ${engineLine}
- **NemoIR Workflow Runtime**: ${provenanceLabel}

${!isWebLLMReady ? '> *Tip: Click **Load** in the top-right model bar to activate local WebGPU synthesis, or click **▾** to connect Ollama / an OpenAI-compatible API.*' : ''}`;
  }

  if (!repoName) {
    return `### System & Repository Status

- **Active Repository**: *None connected*
- **AI Engine**: ${engineLine}
- **Code Definitions Loaded**: ${activeChunksCount}
- **NemoIR Workflow Runtime**: ${provenanceLabel}

*Click **Connect Repo** in the top bar to connect an indexed repository or index a local codebase.*`;
  }

  return `### System & Repository Status

- **Active Repository**: **${repoName}** (\`${repoPath}\`)
- **Indexed Definitions**: **${chunksCount}** definitions (functions, classes, methods)
- **Active Code Tabs**: **${activeChunksCount}** loaded in viewer
- **AI Engine**: ${engineLine}
- **NemoIR Workflow Runtime**: ${provenanceLabel}

${!isWebLLMReady ? '> *Tip: Click **Load** in the top-right model bar to activate local WebGPU synthesis, or click **▾** to connect Ollama / an OpenAI-compatible API.*' : ''}`;
}

export function buildQueryErrorContent(
  rawErrMsg: string,
  err: unknown,
  backendUrl: string
): string {
  const isOffline = isBackendOfflineError(err);
  const isHttpErr = err instanceof ApiHttpError;
  const failureHint = isOffline
    ? `- The local vector backend at \`${backendUrl}\` appears unreachable. Start it with \`uvicorn app.main:app --app-dir backend --port 8000\`.`
    : isHttpErr
    ? `- The backend at \`${backendUrl}\` returned HTTP ${err.status}. Verify your query parameters or re-index the repository.`
    : `- Check local WebGPU SLM / NemoIR status via \`/status\` or retry the query.`;

  return `### Query Execution Failed

**${rawErrMsg}**

${failureHint}
- Type \`/status\` to check environment details or try again.`;
}

export function resolveOverviewSearchTerm(
  activeRepo: RepositoryItem | null | undefined,
  activeRepoPath: string | undefined
): string {
  const manifestText = activeRepo?.manifest || '';
  const manifestComponents = manifestText
    ? manifestText
        .split('\n')
        .filter((line) => line.trim().startsWith('- '))
        .map((line) => line.replace(/^-\s*([A-Za-z0-9_]+).*/, '$1').trim())
        .filter((comp) => comp.length > 1 && !comp.includes(' '))
    : [];

  if (manifestComponents.length > 0) {
    return `${manifestComponents.join(' ')} client service app main core`;
  }
  if (
    activeRepo?.name?.toLowerCase().includes('requests') ||
    activeRepoPath?.toLowerCase().includes('requests')
  ) {
    return 'Session Request Response HTTPAdapter client';
  }
  if (
    activeRepo?.name?.toLowerCase().includes('sample') ||
    activeRepoPath?.toLowerCase().includes('sample')
  ) {
    return 'DataProcessingService BaseEntity calculate_statistics fetch_remote_resource';
  }
  return 'ClassDef class client service app main core controller manager model';
}

export interface BuildSearchOptionsParams {
  isOverview: boolean;
  isAllReposQuery: boolean;
  hasExplicitRepoOp: boolean;
  hasExplicitPathOp: boolean;
  isTestEnv: boolean;
  queryOptions?: { searchMode?: SearchMatcherMode; scopeMode?: SearchScopeMode };
  currentGroup: RepoGroup | null;
  activeRepo: RepositoryItem | null | undefined;
  activeRepoPath: string | undefined;
}

export function buildSearchOptions({
  isOverview,
  isAllReposQuery,
  hasExplicitRepoOp,
  hasExplicitPathOp,
  isTestEnv,
  queryOptions,
  currentGroup,
  activeRepo,
  activeRepoPath,
}: BuildSearchOptionsParams): NemoSearchOptions | undefined {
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

  if (!activeRepoPath && !activeRepo?.id) {
    if (explicitMode || !isTestEnv) {
      return {
        ...(!isTestEnv ? { topK: 15 } : {}),
        ...(explicitMode ? { searchMode: explicitMode } : {}),
      };
    }
    return undefined;
  }

  const opts: NemoSearchOptions = {};
  if (activeRepo?.id) {
    opts.repoId = activeRepo.id;
  } else if (activeRepoPath && !hasExplicitPathOp && !hasExplicitRepoOp) {
    opts.filePath = activeRepoPath;
  }
  if (explicitMode) opts.searchMode = explicitMode;
  if (!isTestEnv) opts.topK = 15;
  return opts;
}

export function buildFollowUpContext(messages: ChatMessage[], followUpBoundary: number): string {
  const priorMsgs = messages
    .slice(followUpBoundary, -1)
    .filter((m) => m.id !== 'welcome-msg' && m.role !== 'system');
  if (priorMsgs.length < 2) {
    return '';
  }
  const prevAsst = priorMsgs[priorMsgs.length - 1];
  const prevUser = priorMsgs[priorMsgs.length - 2];
  if (prevUser?.role === 'user' && prevAsst?.role === 'assistant' && !prevAsst.cancelled) {
    return `Previous Turn:\nUser: ${prevUser.content.slice(0, 140)}\nAssistant: ${prevAsst.content.slice(0, 220)}\n\n`;
  }
  return '';
}
