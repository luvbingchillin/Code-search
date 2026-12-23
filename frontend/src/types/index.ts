import type {
  DeleteAllModelArtifactsResult,
  DeviceCapabilityReport,
  HostProvenance,
  ModelAdapter,
  ModelFitAssessment,
  RetryLoadOptions,
  StorageCapacityAssessment,
  WebLlmLoadFailure,
  WebLlmModelInfo,
  WorkflowEvent,
} from '@nemoir/web-runtime';
import type { CoalescedTimelineItem } from '@nemoir/web-ui';

export interface GitHubRepoMetadata {
  owner: string;
  repo: string;
  full_name: string;
  html_url: string;
  description?: string | null;
  stars: number;
  forks?: number;
  language?: string | null;
  license?: string | null;
  topics?: string[];
  default_branch: string;
  size_kb?: number;
  indexed_commit_sha?: string | null;
  pushed_at?: string | null;
}

export interface GitHubSearchResponse {
  query: string;
  total_count: number;
  items: GitHubRepoMetadata[];
  rate_limit_remaining?: number | null;
}

export interface GitHubIssueItem {
  number: number;
  title: string;
  state: 'open' | 'closed' | string;
  html_url: string;
  is_pull_request?: boolean;
  labels?: string[];
  comments?: number;
  updated_at?: string | null;
}

export interface GitHubIssuesResponse {
  repo_full_name: string;
  query: string;
  total_count: number;
  items: GitHubIssueItem[];
  rate_limit_remaining?: number | null;
}

export interface GitHubSyncStatusResponse {
  repo_id: string;
  full_name: string;
  branch: string;
  indexed_sha?: string | null;
  latest_sha?: string | null;
  is_outdated: boolean;
  html_url: string;
}

export interface SimilarChunksResponse {
  source_chunk_id: string;
  chunks: AstCodeChunk[];
}

export interface RepositoryItem {
  id: string;
  name: string;
  path: string;
  chunksCount: number;
  filesCount?: number;
  chunks_count?: number;
  files_count?: number;
  status?: 'indexed' | 'indexing' | 'not_indexed';
  description?: string;
  manifest?: string;
  lastIndexed?: string;
  last_indexed?: string;
  github_meta?: GitHubRepoMetadata | null;
}

export interface RepoGroup {
  id: string;
  name: string;
  repoIds: string[];
  createdAt?: string;
}

export type AstNodeType =
  | 'FunctionDef'
  | 'AsyncFunctionDef'
  | 'ClassDef'
  | 'Module'
  | 'Assign'
  | 'Block';

export interface MatchLinePreview {
  lineNumber: number;
  lineText: string;
  matchSpans: number[][];
}

export type SearchMatcherMode = 'hybrid' | 'exact' | 'regex';
export type SearchScopeMode = 'active' | 'group' | 'all';

export interface AstCodeChunk {
  id: string;
  filePath: string;
  fileName: string;
  astNodeType: AstNodeType;
  identifier: string; // functionName or className
  startLine: number;
  endLine: number;
  code: string;
  relevanceScore: number; // 0.0 - 1.0
  docstring?: string;
  parameters?: string[];
  decorators?: string[];
  language?: string;
  repoFullName?: string;
  summary?: string;
  imports?: string[];
  calls?: string[];
  bases?: string[];
  matchLines?: MatchLinePreview[];
  matchKind?: 'exact' | 'regex' | 'fts' | 'semantic' | 'hybrid' | string;
}

export type ReActState =
  | 'Idle'
  | 'Thinking'
  | 'Searching AST'
  | 'Synthesizing'
  | 'Complete'
  | 'Error';

export interface AgentStatus {
  state: ReActState;
  currentStepMessage: string;
  elapsedMs: number;
  activeChunkCount: number;
  error?: string;
}

export type ChatSynthesisMode = 'slm' | 'ast-search' | 'chat' | 'no-match' | 'system';

export type InputQueryMode = 'search' | 'chat';

export type InspectorMode = 'closed' | 'files' | 'source' | 'strata' | 'notes';

export type ResearchNoteKind = 'symbol' | 'answer' | 'trace';

export interface ResearchNoteCitation {
  id: string;
  identifier: string;
  filePath?: string;
  startLine?: number;
  endLine?: number;
}

export interface ResearchNoteItem {
  id: string;
  sourceId: string;
  repoId: string;
  kind: ResearchNoteKind;
  title: string;
  filePath?: string;
  startLine?: number;
  endLine?: number;
  astNodeType?: string;
  language?: string;
  code?: string;
  summary?: string;
  query?: string;
  layerName?: string;
  callers?: string[];
  callees?: string[];
  citedSymbols?: ResearchNoteCitation[];
  userNote?: string;
  createdAt: string;
}

export interface DeleteRepositoryResponse {
  repo_id: string;
  deleted_chunks: number;
  deleted_managed_files: boolean;
  message: string;
}

export interface SearchAstResult {
  chunks: AstCodeChunk[];
  totalResults: number;
  latencyMs: number;
  appliedOperators?: Record<string, unknown> | null;
  regexError?: string | null;
}

export interface TurnTraceSnapshot {
  timeline: readonly CoalescedTimelineItem[];
  traceBytes: Uint8Array | null;
  provenance: HostProvenance | null;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: string;
  reActState?: ReActState;
  synthesisMode?: ChatSynthesisMode;
  modelLabel?: string;
  thoughts?: string[];
  citedChunks?: string[]; // IDs of AstCodeChunk
  searchHits?: AstCodeChunk[]; // Snapshot of ranked hits + matched lines for SearchHitCards
  searchQuery?: string; // Original query text for on-demand AI explanation
  searchMatcher?: SearchMatcherMode;
  searchScope?: SearchScopeMode;
  searchGroupName?: string;
  totalResults?: number;
  appliedOperators?: Record<string, unknown> | null;
  regexError?: string | null;
  cancelled?: boolean;
  traceSnapshot?: TurnTraceSnapshot;
  metrics?: {
    latencyMs: number;
    tokensGenerated?: number;
    astNodesSearched?: number;
  };
}

export type WebLLMLoadingStatus = 'unloaded' | 'loading' | 'ready' | 'generating' | 'error';

export interface WebLLMGenerateOptions {
  maxTokens?: number;
  temperature?: number;
  presencePenalty?: number;
  stop?: string | string[];
}

export interface UseWebLLMReturn {
  status: WebLLMLoadingStatus;
  progress: number;
  progressText: string;
  currentModel: string | null;
  providerKind?: 'webgpu' | 'external';
  providerLabel?: string;
  error: string | null;
  isWebGPUSupported: boolean;
  engine: unknown | null;
  loadModel: (modelId?: string) => Promise<void>;
  generate: (
    prompt: string | Array<{ role: 'user' | 'assistant' | 'system'; content: string }>,
    onToken?: (chunk: string, accumulated: string) => void,
    options?: WebLLMGenerateOptions
  ) => Promise<string>;
  generateStream: (
    prompt: string | Array<{ role: 'user' | 'assistant' | 'system'; content: string }>,
    onToken?: (chunk: string, accumulated: string) => void,
    options?: WebLLMGenerateOptions
  ) => Promise<string>;
  initEngine: (modelId?: string) => Promise<void>;
  interrupt: () => void | Promise<void>;
  unload: () => Promise<void>;
  models?: readonly WebLlmModelInfo[];
  cachedModels?: readonly string[];
  deviceCapabilities?: DeviceCapabilityReport | null;
  modelFit?: ModelFitAssessment | null;
  storageAssessment?: StorageCapacityAssessment | null;
  classifiedError?: WebLlmLoadFailure | null;
  selectModel?: (modelId: string) => Promise<void>;
  refreshCatalogAndCache?: () => Promise<void>;
  assessModelStorage?: (modelId: string) => Promise<StorageCapacityAssessment | null>;
  getModelFit?: (modelId: string) => ModelFitAssessment | null;
  retryLoad?: (modelId?: string, opts?: RetryLoadOptions) => Promise<void>;
  deleteModelCache?: (modelId: string) => Promise<void>;
  clearAllModelCaches?: () => Promise<DeleteAllModelArtifactsResult | null>;
  createModelAdapter?: () => ModelAdapter;
}

export type NemoWasmStatus = 'uninitialized' | 'initializing' | 'ready' | 'error';

export interface NemoSearchOptions {
  topK?: number;
  filters?: {
    repo?: string;
    astNodeType?: AstNodeType;
    filePath?: string;
    identifier?: string;
    language?: string;
  };
  searchType?: 'semantic' | 'exact';
  searchMode?: SearchMatcherMode | 'semantic';
  exactMatch?: boolean;
  filePath?: string;
  identifier?: string;
  repoId?: string;
  language?: string;
  offset?: number;
}

export interface CodeRetrievalWorkflowRunParams {
  query: string;
  searchQuery?: string;
  searchOptions?: NemoSearchOptions;
  isOverview?: boolean;
  skipCalleeEnrichment?: boolean;
  repoId?: string;
  repoName?: string;
  repoManifest?: string | null;
  followUpContext?: string;
  maxPromptTokens?: number;
  maxOutputTokens?: number;
  focalMaxChars?: number;
  maxCandidateChunks?: number;
  temperature?: number;
  activeModelId?: string | null;
  modelAdapter?: ModelAdapter;
  searchUrlOverride?: string;
  onChunksResolved?: (chunks: AstCodeChunk[]) => void;
  onSearchMetadata?: (meta: {
    totalResults: number;
    latencyMs: number;
    appliedOperators?: Record<string, unknown> | null;
    regexError?: string | null;
  }) => void;
  onCalleeLoaded?: (callee: AstCodeChunk, focalIdentifier: string) => void;
  signal?: AbortSignal;
}

export interface UseNemoIRReturn {
  wasmStatus: NemoWasmStatus;
  isReady: boolean;
  initNemo: (wasmUrl?: string, workflowUrl?: string) => Promise<void>;
  searchAstChunks: (query: string, options?: NemoSearchOptions) => Promise<AstCodeChunk[]>;
  searchAstChunksDetailed?: (
    query: string,
    options?: NemoSearchOptions
  ) => Promise<SearchAstResult>;
  lookupEntity?: (name: string, options?: { repoId?: string }) => Promise<AstCodeChunk[]>;
  executeWorkflow: (input: Record<string, unknown>) => Promise<unknown>;
  provenance?: HostProvenance | null;
  compiledIr?: unknown;
  runWorkflowStream?: (params: CodeRetrievalWorkflowRunParams) => AsyncIterable<WorkflowEvent>;
  lastTraceBytes?: Uint8Array | null;
  exportLastTrace?: (filename?: string) => boolean;
}

export interface RepositoryTreeResponse {
  repo_id: string;
  repo_name: string;
  total_files: number;
  total_symbols: number;
  tree: FileTreeNode[];
}

export interface RepositoryManifestResponse {
  repo_id: string;
  repo_name: string;
  manifest: string;
  core_components?: string[];
}

export interface FileTreeNode {
  filePath: string;
  fileName: string;
  symbolsCount: number;
  symbols: FileSymbolNode[];
}

export interface FileSymbolNode {
  id: string;
  identifier: string;
  astNodeType: string;
  startLine: number;
  endLine: number;
  parameters?: string[];
}

export interface StrataNodeDTO {
  id: string;
  identifier: string;
  filePath: string;
  astNodeType: string;
  tier: number;
  startLine?: number;
  endLine?: number;
  calls?: string[];
  bases?: string[];
  topoDepth?: number;
  sccId?: number | null;
  inCycle?: boolean;
  moduleId?: string | null;
  [key: string]: unknown;
}

export interface StrataEdgeDTO {
  id: string;
  source: string;
  target: string;
  callName?: string;
  edgeType?: 'call' | 'inherits' | string;
  isCycleEdge?: boolean;
  direction?: 'downward' | 'upward' | 'lateral' | string;
  [key: string]: unknown;
}

export interface StrataModuleNodeDTO {
  id: string;
  filePath: string;
  label: string;
  directory?: string;
  tier: number;
  topoDepth?: number;
  sccId?: number;
  inCycle?: boolean;
  symbolCount?: number;
  classCount?: number;
  functionCount?: number;
  loc?: number;
  inDegree?: number;
  outDegree?: number;
  symbolIds?: string[];
  topSymbols?: string[];
}

export interface StrataModuleEdgeDTO {
  id: string;
  source: string;
  target: string;
  weight?: number;
  callCount?: number;
  importCount?: number;
  inheritsCount?: number;
  isCycleEdge?: boolean;
  direction?: 'downward' | 'upward' | 'lateral' | string;
  sampleCalls?: string[];
}

export interface StrataCycleInfoDTO {
  sccId: number;
  members: string[];
  edgeCount: number;
}

export interface StrataTierDTO {
  tier: number;
  name: string;
  description: string;
  color?: string;
  nodeCount?: number;
  node_count?: number;
  moduleCount?: number;
}

export interface StrataGraphResponse {
  repo_id?: string;
  repoId?: string;
  nodes: StrataNodeDTO[];
  edges: StrataEdgeDTO[];
  tiers: StrataTierDTO[];
  total_nodes?: number;
  totalNodes?: number;
  total_edges?: number;
  totalEdges?: number;
  modules?: StrataModuleNodeDTO[];
  moduleEdges?: StrataModuleEdgeDTO[];
  cycles?: StrataCycleInfoDTO[];
  layeringMethod?: string;
}

export interface UseReActAgentReturn {
  agentStatus: AgentStatus;
  messages: ChatMessage[];
  activeChunks: AstCodeChunk[];
  selectedChunkId: string | null;
  streamingTokens?: string;
  explainingMessageId?: string | null;
  workflowEvents?: readonly WorkflowEvent[];
  timeline?: readonly CoalescedTimelineItem[];
  traceBytes?: Uint8Array | null;
  exportTrace?: () => boolean;
  submitQuery: (
    query: string,
    options?: { searchMode?: SearchMatcherMode; scopeMode?: SearchScopeMode }
  ) => Promise<void>;
  explainMessage?: (messageId: string) => Promise<void>;
  cancelQuery: () => void;
  setSelectedChunkId: (id: string) => void;
  setActiveChunks?: (chunks: AstCodeChunk[]) => void;
  reset: () => void;
  resetRepoContext?: () => void;
  clearMessages?: () => void;
  addMessage?: (msg: ChatMessage) => void;
  chunkCacheById?: Record<string, AstCodeChunk>;
}
