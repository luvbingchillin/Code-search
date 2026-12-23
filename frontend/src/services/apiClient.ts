/**
 * FastAPI Retrieval Backend Client
 * Connects the frontend Edge AI ReAct loop with the Python FastAPI backend.
 */
import {
  AstCodeChunk,
  AstNodeType,
  ChatMessage,
  DeleteRepositoryResponse,
  GitHubIssuesResponse,
  GitHubRepoMetadata,
  GitHubSearchResponse,
  GitHubSyncStatusResponse,
  NemoSearchOptions,
  RepositoryItem,
  RepositoryTreeResponse,
  RepositoryManifestResponse,
  SearchAstResult,
  SearchMatcherMode,
  SimilarChunksResponse,
  StrataGraphResponse,
} from '../types';

export class ApiHttpError extends Error {
  public readonly status: number;
  public readonly detail: string;

  constructor(status: number, detail: string) {
    super(`API Error ${status}: ${detail}`);
    this.name = 'ApiHttpError';
    this.status = status;
    this.detail = detail;
  }
}

export class BackendOfflineError extends Error {
  constructor(message = 'Backend service is unreachable') {
    super(message);
    this.name = 'BackendOfflineError';
  }
}

export function isBackendOfflineError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof BackendOfflineError) return true;
  if (err instanceof ApiHttpError) return false;
  const msg = String((err as { message?: string }).message || '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network offline') ||
    msg.includes('connection refused') ||
    msg.includes('econnrefused') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('unreachable')
  );
}

export interface SearchResponse {
  query: string;
  total_results: number;
  chunks: AstCodeChunk[];
  latency_ms: number;
  applied_operators?: Record<string, unknown> | null;
  regex_error?: string | null;
}

export interface IndexProgressResponse {
  job_id: string;
  stage: string;
  message: string;
  current: number;
  total: number;
  percent: number;
}

export interface EntityLookupResponse {
  identifier: string;
  count: number;
  chunks: AstCodeChunk[];
}

export interface HealthResponse {
  status: string;
  vector_db: string;
  total_chunks: number;
  embedding_dimension: number;
  embedding_model: string;
}

export interface IndexResponse {
  indexed_files: number;
  extracted_chunks: number;
  elapsed_seconds: number;
  repo_id?: string | null;
  repo_path?: string | null;
}

export interface SearchRequest {
  query: string;
  top_k?: number;
  ast_node_type?: AstNodeType;
  file_path?: string;
  repo_id?: string;
  search_mode?: SearchMatcherMode | 'semantic';
  language?: string;
  offset?: number;
}

export interface ApiClientConfig {
  baseUrl?: string;
  timeoutMs?: number;
}

export class ApiClient {
  private baseUrl: string;
  private timeoutMs: number;
  private activeRepoId: string | null = null;
  private lastSearchMetadata: {
    totalResults: number;
    latencyMs: number;
    appliedOperators?: Record<string, unknown> | null;
    regexError?: string | null;
  } | null = null;

  constructor(config?: ApiClientConfig) {
    const envUrl =
      typeof import.meta !== 'undefined' && (import.meta as any).env
        ? ((import.meta as any).env.VITE_API_URL as string | undefined)
        : undefined;
    this.baseUrl = (config?.baseUrl || envUrl || 'http://localhost:8000').replace(/\/+$/, '');
    this.timeoutMs = config?.timeoutMs ?? 30000;
  }

  public getBaseUrl(): string {
    return this.baseUrl;
  }

  public setBaseUrl(url: string): void {
    this.baseUrl = url.replace(/\/+$/, '');
  }

  public setActiveRepoId(repoId: string | null): void {
    this.activeRepoId = repoId;
  }

  public getActiveRepoId(): string | null {
    return this.activeRepoId;
  }

  public getLastSearchMetadata() {
    return this.lastSearchMetadata;
  }

  private async request<T>(
    endpoint: string,
    options?: RequestInit & { timeoutMs?: number }
  ): Promise<T> {
    const { timeoutMs = this.timeoutMs, ...fetchOptions } = options || {};
    const controller = new AbortController();
    let isTimedOut = false;
    const timeoutId = setTimeout(() => {
      isTimedOut = true;
      try {
        controller.abort(new DOMException(`Request to ${endpoint} timed out (aborted after ${timeoutMs}ms)`, 'AbortError'));
      } catch {
        controller.abort();
      }
    }, timeoutMs);

    const onCallerAbort = () => {
      try {
        controller.abort(fetchOptions.signal?.reason);
      } catch {
        controller.abort();
      }
    };
    if (fetchOptions.signal) {
      if (fetchOptions.signal.aborted) {
        onCallerAbort();
      } else {
        fetchOptions.signal.addEventListener('abort', onCallerAbort, { once: true });
      }
    }

    const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
    const url = `${this.baseUrl}${cleanEndpoint}`;

    try {
      const response = await fetch(url, {
        ...fetchOptions,
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(fetchOptions.headers || {}),
        },
      });

      if (!response.ok) {
        let errorDetail = response.statusText;
        try {
          const errJson = await response.json();
          errorDetail = errJson.detail || JSON.stringify(errJson);
        } catch {
          // fallback to statusText
        }
        throw new ApiHttpError(response.status, errorDetail);
      }

      return (await response.json()) as T;
    } catch (err: any) {
      if (err?.name === 'AbortError' || err?.name === 'TimeoutError' || isTimedOut) {
        const defaultMsg = isTimedOut
          ? `Request to ${cleanEndpoint} timed out (aborted after ${timeoutMs}ms)`
          : 'The operation was aborted';
        const rawReason = controller.signal?.reason;
        const reasonMsg =
          typeof rawReason === 'string'
            ? rawReason
            : rawReason?.message || err?.message;

        const finalMsg =
          reasonMsg && !reasonMsg.includes('without reason')
            ? reasonMsg
            : defaultMsg;

        const normalizedError = new DOMException(finalMsg, isTimedOut ? 'TimeoutError' : 'AbortError');
        throw normalizedError;
      }
      if (err instanceof ApiHttpError || err instanceof BackendOfflineError) {
        throw err;
      }
      if (isBackendOfflineError(err)) {
        throw new BackendOfflineError(err?.message || `Failed to reach ${this.baseUrl}`);
      }
      throw err;
    } finally {
      clearTimeout(timeoutId);
      if (fetchOptions.signal) {
        fetchOptions.signal.removeEventListener('abort', onCallerAbort);
      }
    }
  }

  public async getHealth(options?: { signal?: AbortSignal }): Promise<HealthResponse> {
    return this.request<HealthResponse>('/api/v1/health', {
      method: 'GET',
      signal: options?.signal,
    });
  }

  public async search(
    request: SearchRequest,
    options?: { signal?: AbortSignal }
  ): Promise<SearchResponse> {
    return this.request<SearchResponse>('/api/v1/search', {
      method: 'POST',
      body: JSON.stringify(request),
      signal: options?.signal,
    });
  }

  public async indexRepository(
    sourceDir: string,
    options?: {
      forceReindex?: boolean;
      includeAllLanguages?: boolean;
      signal?: AbortSignal;
      timeoutMs?: number;
      jobId?: string;
    }
  ): Promise<IndexResponse> {
    return this.request<IndexResponse>('/api/v1/index', {
      method: 'POST',
      body: JSON.stringify({
        source_dir: sourceDir,
        force_reindex: options?.forceReindex ?? false,
        include_all_languages: options?.includeAllLanguages ?? false,
        ...(options?.jobId ? { job_id: options.jobId } : {}),
      }),
      signal: options?.signal,
      timeoutMs: options?.timeoutMs ?? 180000,
    });
  }

  public async indexGitHubRepo(
    repoUrl: string,
    branch?: string,
    options?: { signal?: AbortSignal; timeoutMs?: number; jobId?: string }
  ): Promise<IndexResponse> {
    return this.request<IndexResponse>('/api/v1/index/github', {
      method: 'POST',
      body: JSON.stringify({
        repo_url: repoUrl,
        ...(branch ? { branch } : {}),
        ...(options?.jobId ? { job_id: options.jobId } : {}),
      }),
      signal: options?.signal,
      timeoutMs: options?.timeoutMs ?? 300000,
    });
  }

  public async indexUploadedFiles(
    repoName: string,
    files: Array<{ path: string; content: string }>,
    options?: { signal?: AbortSignal; timeoutMs?: number; jobId?: string }
  ): Promise<IndexResponse> {
    return this.request<IndexResponse>('/api/v1/index/upload', {
      method: 'POST',
      body: JSON.stringify({
        repo_name: repoName,
        files,
        ...(options?.jobId ? { job_id: options.jobId } : {}),
      }),
      signal: options?.signal,
      timeoutMs: options?.timeoutMs ?? 180000,
    });
  }

  public async getIndexProgress(
    jobId: string,
    options?: { signal?: AbortSignal }
  ): Promise<IndexProgressResponse | null> {
    try {
      return await this.request<IndexProgressResponse>(
        `/api/v1/index/progress/${encodeURIComponent(jobId)}`,
        { method: 'GET', signal: options?.signal, timeoutMs: 5000 }
      );
    } catch {
      return null;
    }
  }

  public async lookupEntity(
    identifier: string,
    options?: { repoId?: string; signal?: AbortSignal }
  ): Promise<EntityLookupResponse> {
    const encoded = encodeURIComponent(identifier);
    const scopedRepo = options?.repoId ?? this.activeRepoId;
    const suffix = scopedRepo ? `?repo_id=${encodeURIComponent(scopedRepo)}` : '';
    return this.request<EntityLookupResponse>(`/api/v1/entity/${encoded}${suffix}`, {
      method: 'GET',
      signal: options?.signal,
    });
  }

  private inflightChunkRequests = new Map<string, Promise<AstCodeChunk>>();

  public async getChunkById(
    id: string,
    options?: { signal?: AbortSignal }
  ): Promise<AstCodeChunk> {
    if (!options?.signal) {
      const existing = this.inflightChunkRequests.get(id);
      if (existing) return existing;
    }
    const encoded = encodeURIComponent(id);
    const req = this.request<AstCodeChunk>(`/api/v1/chunks/${encoded}`, {
      method: 'GET',
      signal: options?.signal,
    });
    if (!options?.signal) {
      this.inflightChunkRequests.set(id, req);
      void req.finally(() => {
        if (this.inflightChunkRequests.get(id) === req) {
          this.inflightChunkRequests.delete(id);
        }
      });
    }
    return req;
  }

  public async searchAstChunksDetailed(
    query: string,
    options?: NemoSearchOptions & { signal?: AbortSignal }
  ): Promise<SearchAstResult> {
    // Preserve compatibility with tests that spy/mock `apiClient.searchAstChunks` directly
    if (this.searchAstChunks !== ApiClient.prototype.searchAstChunks) {
      const chunks = await this.searchAstChunks(query, options);
      const meta = this.lastSearchMetadata;
      return {
        chunks,
        totalResults: meta?.totalResults ?? chunks.length,
        latencyMs: meta?.latencyMs ?? 0,
        appliedOperators: meta?.appliedOperators ?? null,
        regexError: meta?.regexError ?? null,
      };
    }

    const trimmed = query.trim();
    if (!trimmed) {
      const emptyMeta = { totalResults: 0, latencyMs: 0 };
      this.lastSearchMetadata = emptyMeta;
      return {
        chunks: [],
        totalResults: 0,
        latencyMs: 0,
        appliedOperators: null,
        regexError: null,
      };
    }

    const requestedRepo = options?.repoId ?? options?.filters?.repo;
    const isAllRepos = requestedRepo === '__all__' || requestedRepo === '*';
    const scopedRepo = isAllRepos ? '__all__' : requestedRepo ?? this.activeRepoId ?? undefined;
    const isExplicitExact = options?.searchType === 'exact' || options?.exactMatch === true;
    const isEntityPrefix = trimmed.startsWith('entity:') || trimmed.startsWith('exact:');
    const entityTarget = isEntityPrefix
      ? trimmed.replace(/^(entity:|exact:)\s*/, '')
      : options?.filters?.identifier || options?.identifier;

    if (isExplicitExact || isEntityPrefix || options?.filters?.identifier || options?.identifier) {
      const target = entityTarget || trimmed;
      const started = performance.now();
      const response = await this.lookupEntity(target, {
        ...(scopedRepo ? { repoId: scopedRepo } : {}),
        signal: options?.signal,
      });
      const allChunks = response.chunks || [];
      const sliced =
        options?.topK && options.topK > 0 ? allChunks.slice(0, options.topK) : allChunks;
      const latencyMs = Math.round(performance.now() - started);
      this.lastSearchMetadata = { totalResults: allChunks.length, latencyMs };
      return {
        chunks: sliced,
        totalResults: allChunks.length,
        latencyMs,
        appliedOperators: null,
        regexError: null,
      };
    }

    const searchPayload: SearchRequest = {
      query: trimmed,
      top_k: options?.topK ?? 5,
      ast_node_type: options?.filters?.astNodeType,
      file_path: options?.filters?.filePath || options?.filePath,
    };
    if (options?.searchMode) {
      searchPayload.search_mode = options.searchMode;
    }
    if (options?.language ?? options?.filters?.language) {
      searchPayload.language = options?.language ?? options?.filters?.language;
    }
    if (options?.offset !== undefined) {
      searchPayload.offset = options.offset;
    }
    if (scopedRepo) {
      searchPayload.repo_id = scopedRepo;
    }

    const response = await this.search(searchPayload, { signal: options?.signal });
    const chunks = response.chunks || [];
    const totalResults = response.total_results ?? chunks.length;
    const latencyMs = response.latency_ms ?? 0;
    const appliedOperators = response.applied_operators ?? null;
    const regexError = response.regex_error ?? null;
    this.lastSearchMetadata = { totalResults, latencyMs, appliedOperators, regexError };
    return {
      chunks,
      totalResults,
      latencyMs,
      appliedOperators,
      regexError,
    };
  }

  /**
   * High-level routing method for useNemoIR:
   * Dispatches between exact-match entity lookup and semantic vector search.
   */
  public async searchAstChunks(
    query: string,
    options?: NemoSearchOptions & { signal?: AbortSignal }
  ): Promise<AstCodeChunk[]> {
    const detailed = await this.searchAstChunksDetailed(query, options);
    return detailed.chunks;
  }

  public async deleteRepository(
    repoId: string,
    options?: { signal?: AbortSignal }
  ): Promise<DeleteRepositoryResponse> {
    return this.request<DeleteRepositoryResponse>(
      `/api/v1/repos/${encodeURIComponent(repoId)}`,
      {
        method: 'DELETE',
        signal: options?.signal,
      }
    );
  }

  public async getRepositories(): Promise<RepositoryItem[]> {
    const resp = await this.request<{ repositories: RepositoryItem[]; total: number }>('/api/v1/repos');
    return resp.repositories.map((r: RepositoryItem) => ({
      ...r,
      chunksCount: r.chunks_count ?? r.chunksCount ?? 0,
      filesCount: r.files_count ?? r.filesCount ?? 0,
    }));
  }

  public async getRepoChunks(repoIdOrPath: string, limit: number = 10): Promise<AstCodeChunk[]> {
    try {
      return await this.request<AstCodeChunk[]>(
        `/api/v1/repos/${encodeURIComponent(repoIdOrPath)}/chunks?limit=${limit}`
      );
    } catch {
      return [];
    }
  }

  public async getRepoTree(
    repoId: string,
    options?: { signal?: AbortSignal; throwOnError?: boolean }
  ): Promise<RepositoryTreeResponse | null> {
    try {
      return await this.request<RepositoryTreeResponse>(
        `/api/v1/repos/${encodeURIComponent(repoId)}/tree`,
        { method: 'GET', signal: options?.signal }
      );
    } catch (err) {
      if (options?.throwOnError) throw err;
      return null;
    }
  }

  public async getRepoManifest(
    repoId: string,
    options?: { signal?: AbortSignal }
  ): Promise<RepositoryManifestResponse | null> {
    try {
      return await this.request<RepositoryManifestResponse>(
        `/api/v1/repos/${encodeURIComponent(repoId)}/manifest`,
        { method: 'GET', signal: options?.signal }
      );
    } catch {
      return null;
    }
  }

  public async getRepoStrataGraph(
    repoId: string,
    options?: { signal?: AbortSignal }
  ): Promise<StrataGraphResponse> {
    return this.request<StrataGraphResponse>(
      `/api/v1/repos/${encodeURIComponent(repoId)}/strata-graph`,
      { method: 'GET', signal: options?.signal }
    );
  }

  public async getRepoFileContent(
    repoId: string,
    filePath: string,
    options?: { signal?: AbortSignal; throwOnError?: boolean }
  ): Promise<{ repo_id: string; file_path: string; content: string; total_lines: number } | null> {
    try {
      const url = `/api/v1/repos/${encodeURIComponent(repoId)}/file?path=${encodeURIComponent(filePath)}`;
      return await this.request<{ repo_id: string; file_path: string; content: string; total_lines: number }>(url, {
        method: 'GET',
        signal: options?.signal,
      });
    } catch (err) {
      if (options?.throwOnError) throw err;
      return null;
    }
  }

  public async searchGitHubRepos(
    query: string,
    options?: { language?: string; perPage?: number; signal?: AbortSignal }
  ): Promise<GitHubSearchResponse> {
    const params = new URLSearchParams({ q: query.trim() });
    if (options?.language) params.set('language', options.language);
    if (options?.perPage) params.set('per_page', String(options.perPage));
    return this.request<GitHubSearchResponse>(`/api/v1/github/search?${params.toString()}`, {
      method: 'GET',
      signal: options?.signal,
    });
  }

  public async getGitHubRepoMetadata(
    owner: string,
    repo: string,
    options?: { signal?: AbortSignal }
  ): Promise<GitHubRepoMetadata> {
    return this.request<GitHubRepoMetadata>(
      `/api/v1/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
      { method: 'GET', signal: options?.signal }
    );
  }

  public async searchGitHubIssues(
    owner: string,
    repo: string,
    query: string,
    options?: { perPage?: number; signal?: AbortSignal }
  ): Promise<GitHubIssuesResponse> {
    const params = new URLSearchParams({ q: query.trim() });
    if (options?.perPage) params.set('per_page', String(options.perPage));
    return this.request<GitHubIssuesResponse>(
      `/api/v1/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues?${params.toString()}`,
      { method: 'GET', signal: options?.signal }
    );
  }

  public async getWorkspaceConversation(
    scopeKey: string,
    options?: { signal?: AbortSignal }
  ): Promise<{ scope_key: string; messages: ChatMessage[]; updated_at: string | null }> {
    const params = new URLSearchParams({ scope_key: scopeKey });
    return this.request<{ scope_key: string; messages: ChatMessage[]; updated_at: string | null }>(
      `/api/v1/workspace/conversation?${params.toString()}`,
      { method: 'GET', signal: options?.signal }
    );
  }

  public async saveWorkspaceConversation(
    scopeKey: string,
    messages: ChatMessage[],
    options?: { signal?: AbortSignal }
  ): Promise<{ scope_key: string; message_count: number; updated_at: string }> {
    return this.request<{ scope_key: string; message_count: number; updated_at: string }>(
      '/api/v1/workspace/conversation',
      {
        method: 'PUT',
        body: JSON.stringify({ scope_key: scopeKey, messages }),
        signal: options?.signal,
      }
    );
  }

  public async deleteWorkspaceConversation(
    scopeKey: string,
    options?: { signal?: AbortSignal }
  ): Promise<{ scope_key: string; deleted: boolean }> {
    const params = new URLSearchParams({ scope_key: scopeKey });
    return this.request<{ scope_key: string; deleted: boolean }>(
      `/api/v1/workspace/conversation?${params.toString()}`,
      { method: 'DELETE', signal: options?.signal }
    );
  }

  public async getRepoGitHubStatus(
    repoId: string,
    options?: { signal?: AbortSignal }
  ): Promise<GitHubSyncStatusResponse> {
    return this.request<GitHubSyncStatusResponse>(
      `/api/v1/repos/${encodeURIComponent(repoId)}/github-status`,
      { method: 'GET', signal: options?.signal }
    );
  }

  public async getSimilarChunks(
    chunkId: string,
    options?: { topK?: number; repoId?: string; signal?: AbortSignal }
  ): Promise<SimilarChunksResponse> {
    const encoded = encodeURIComponent(chunkId);
    const params = new URLSearchParams();
    if (options?.topK) params.set('top_k', String(options.topK));
    const scopedRepo = options?.repoId ?? this.activeRepoId ?? undefined;
    if (scopedRepo) params.set('repo_id', scopedRepo);
    const qs = params.toString();
    return this.request<SimilarChunksResponse>(
      `/api/v1/chunks/${encoded}/similar${qs ? `?${qs}` : ''}`,
      { method: 'GET', signal: options?.signal }
    );
  }
}

export const apiClient = new ApiClient();
