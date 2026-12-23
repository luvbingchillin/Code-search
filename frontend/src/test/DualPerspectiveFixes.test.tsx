import React from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useReActAgent } from '../hooks/useReActAgent';
import { useExternalLLM } from '../hooks/useExternalLLM';
import { ResearchFeed } from '../components/studio/ResearchFeed';
import { RepoBriefing } from '../components/studio/RepoBriefing';
import { EvidenceInspector } from '../components/studio/EvidenceInspector';
import { ModelManagerModal } from '../components/model/ModelManagerModal';
import { RepoFileTree } from '../components/viewer/RepoFileTree';
import { apiClient } from '../services/apiClient';
import type { AstCodeChunk, ChatMessage, RepositoryItem } from '../types';

const REPO_A: RepositoryItem = {
  id: 'repo-a',
  name: 'org/repo-a',
  path: 'repo-a',
  chunksCount: 10,
  filesCount: 2,
  status: 'indexed',
};

const REPO_B: RepositoryItem = {
  id: 'repo-b',
  name: 'org/repo-b',
  path: 'repo-b',
  chunksCount: 12,
  filesCount: 3,
  status: 'indexed',
};

const SAMPLE_CHUNK: AstCodeChunk = {
  id: 'sessions.py:Session.send:10',
  filePath: 'src/requests/sessions.py',
  fileName: 'sessions.py',
  astNodeType: 'FunctionDef',
  identifier: 'Session.send',
  startLine: 10,
  endLine: 25,
  code: 'def send(self, request):\n    return request\n',
  relevanceScore: 0.94,
  repoFullName: 'repo-a',
};

describe('Dual-Perspective Audit Regression Suite', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does not fire a redundant PUT after hydrating persisted messages and cancels in-flight runs on repo switch', async () => {
    const savedByScope: Record<string, ChatMessage[]> = {
      'repo:repo-a': [
        { id: 'u-a1', role: 'user', content: 'Old Repo A question', timestamp: '09:00' },
      ],
      'repo:repo-b': [
        { id: 'u-b1', role: 'user', content: 'Old Repo B question', timestamp: '09:05' },
      ],
    };

    vi.spyOn(apiClient, 'getWorkspaceConversation').mockImplementation(async (scopeKey) => ({
      scope_key: scopeKey,
      messages: savedByScope[scopeKey] ?? [],
      updated_at: '2026-12-23T00:00:00Z',
    }));
    const saveSpy = vi
      .spyOn(apiClient, 'saveWorkspaceConversation')
      .mockResolvedValue({ scope_key: 'repo:repo-a', message_count: 1, updated_at: '2026-12-23T00:01:00Z' });

    let resolveSlowSearch: ((chunks: AstCodeChunk[]) => void) | null = null;
    vi.spyOn(apiClient, 'searchAstChunksDetailed').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSlowSearch = (chunks) =>
            resolve({
              chunks,
              totalResults: chunks.length,
              latencyMs: 5,
              appliedOperators: null,
              regexError: null,
            });
        })
    );

    const { result, rerender } = renderHook(
      ({ repo }: { repo: RepositoryItem | null }) =>
        useReActAgent({
          activeRepo: repo,
          initialChunks: [],
          enableConversationPersistence: true,
        }),
      { initialProps: { repo: REPO_A as RepositoryItem | null } }
    );

    await waitFor(() => {
      expect(result.current.messages.some((m) => m.id === 'u-a1')).toBe(true);
    });

    // Wait longer than the 350ms save debounce — hydrating unchanged history must NOT trigger PUT
    await new Promise((r) => setTimeout(r, 420));
    expect(saveSpy).not.toHaveBeenCalled();

    // Start a slow query on Repo A, then switch to Repo B before it completes
    act(() => {
      void result.current.submitQuery('Explain Session.send');
    });
    rerender({ repo: REPO_B });

    await waitFor(() => {
      expect(result.current.messages.some((m) => m.id === 'u-b1')).toBe(true);
    });

    // Resolve Repo A's late search; it must NOT leak into Repo B's thread
    act(() => {
      resolveSlowSearch?.([SAMPLE_CHUNK]);
    });
    await new Promise((r) => setTimeout(r, 420));

    expect(result.current.messages.some((m) => m.content.includes('Explain Session.send'))).toBe(false);
    expect(saveSpy.mock.calls.some(([scope]) => scope === 'repo:repo-b')).toBe(false);
  });

  it('requires an API key before reporting OpenAI external provider as ready', () => {
    const { result } = renderHook(() => useExternalLLM());

    act(() => {
      result.current.selectPreset('openai');
      result.current.activateExternal({ preset: 'openai', apiKey: '' });
    });

    expect(result.current.needsApiKey).toBe(true);
    expect(result.current.isActive).toBe(false);
    expect(result.current.status).toBe('unloaded');

    act(() => {
      result.current.updateConfig({ apiKey: 'sk-test-session-key' });
    });

    expect(result.current.needsApiKey).toBe(false);
    expect(result.current.isActive).toBe(true);
    expect(result.current.status).toBe('ready');
  });

  it('shows Explain matches with AI on pre-loaded Hybrid results once an LLM is ready, and Ollama option on unloaded Exact results', () => {
    const hybridMsg: ChatMessage = {
      id: 'm-hybrid',
      role: 'assistant',
      content: 'Matched Session.send',
      timestamp: '10:00',
      synthesisMode: 'ast-search',
      searchMatcher: 'hybrid',
      searchHits: [SAMPLE_CHUNK],
      citedChunks: [SAMPLE_CHUNK.id],
    };
    const exactMsg: ChatMessage = {
      id: 'm-exact',
      role: 'assistant',
      content: 'Exact match',
      timestamp: '10:01',
      synthesisMode: 'ast-search',
      searchMatcher: 'exact',
      searchHits: [SAMPLE_CHUNK],
      citedChunks: [SAMPLE_CHUNK.id],
    };
    const onExplain = vi.fn();
    const onOpenModelManager = vi.fn();

    const { rerender } = render(
      <ResearchFeed
        messages={[hybridMsg]}
        chunks={[SAMPLE_CHUNK]}
        status={{ state: 'Complete', currentStepMessage: 'Done', activeChunkCount: 1, elapsedMs: 5 }}
        onSelectChunk={vi.fn()}
        onSelectPrompt={vi.fn()}
        onExplainMessage={onExplain}
        onOpenConnectRepo={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenAtlas={vi.fn()}
        webLLMStatus="ready"
        selectedModelLabel="Qwen 1.5B"
      />
    );

    const explainBtn = screen.getByTestId('explain-matches-btn');
    fireEvent.click(explainBtn);
    expect(onExplain).toHaveBeenCalledWith('m-hybrid');

    rerender(
      <ResearchFeed
        messages={[exactMsg]}
        chunks={[SAMPLE_CHUNK]}
        status={{ state: 'Complete', currentStepMessage: 'Done', activeChunkCount: 1, elapsedMs: 5 }}
        onSelectChunk={vi.fn()}
        onSelectPrompt={vi.fn()}
        onExplainMessage={onExplain}
        onOpenConnectRepo={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenAtlas={vi.fn()}
        onOpenModelManager={onOpenModelManager}
        webLLMStatus="unloaded"
        isWebGPUSupported={false}
        selectedModelLabel="Qwen 1.5B"
      />
    );

    const ollamaBtn = screen.getByTestId('explain-connect-external-llm-btn');
    fireEvent.click(ollamaBtn);
    expect(onOpenModelManager).toHaveBeenCalledTimes(1);
  });

  it('opens 0-symbol files directly on click and symbol files via the Open button in RepoFileTree', async () => {
    vi.spyOn(apiClient, 'getRepoTree').mockResolvedValue({
      repo_id: 'repo-a',
      repo_name: 'org/repo-a',
      total_files: 2,
      total_symbols: 1,
      tree: [
        {
          filePath: 'README.md',
          fileName: 'README.md',
          symbolsCount: 0,
          symbols: [],
        },
        {
          filePath: 'src/app.py',
          fileName: 'app.py',
          symbolsCount: 1,
          symbols: [
            {
              id: 'app.py:main:1',
              identifier: 'main',
              astNodeType: 'FunctionDef',
              startLine: 1,
              endLine: 4,
            },
          ],
        },
      ],
    });

    const onOpenFile = vi.fn();
    render(
      <RepoFileTree
        repoId="repo-a"
        activeChunkId={null}
        onSelectSymbol={vi.fn()}
        onOpenFile={onOpenFile}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('tree-file-README.md')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('README.md'));
    expect(onOpenFile).toHaveBeenCalledWith('README.md', 'README.md');

    fireEvent.click(screen.getByTestId('tree-open-file-app.py'));
    expect(onOpenFile).toHaveBeenCalledWith('src/app.py', 'app.py');
  });

  it('transitions RepoBriefing cleanly between disconnected and connected states without hook-count crash', () => {
    const repoWithManifest: RepositoryItem = {
      ...REPO_A,
      manifest: 'org/repo-a is a test repo.\n\nCore components:\n- Session\n- HTTPAdapter',
    };
    const commonProps = {
      webLLMStatus: 'unloaded' as const,
      selectedModelLabel: 'Qwen 1.5B',
      onSelectPrompt: vi.fn(),
      onOpenConnectRepo: vi.fn(),
      onOpenFiles: vi.fn(),
      onOpenAtlas: vi.fn(),
      onLoadWebLLM: vi.fn(),
    };

    const { rerender } = render(<RepoBriefing activeRepo={null} {...commonProps} />);
    expect(screen.getByTestId('studio-empty-briefing')).toBeInTheDocument();

    rerender(<RepoBriefing activeRepo={repoWithManifest} {...commonProps} />);
    expect(screen.getByTestId('studio-repo-briefing')).toBeInTheDocument();
    expect(screen.getByText('Session')).toBeInTheDocument();

    rerender(<RepoBriefing activeRepo={null} {...commonProps} />);
    expect(screen.getByTestId('studio-empty-briefing')).toBeInTheDocument();
  });

  it('closes expanded Source Find on Escape without propagating to window un-expand handler', () => {
    const windowEscSpy = vi.fn();
    window.addEventListener('keydown', windowEscSpy);
    try {
      render(
        <EvidenceInspector
          mode="source"
          onChangeMode={vi.fn()}
          onClose={vi.fn()}
          isExpanded={true}
          onToggleExpand={vi.fn()}
          chunks={[SAMPLE_CHUNK]}
          selectedChunkId={SAMPLE_CHUNK.id}
          onSelectChunk={vi.fn()}
          activeRepoId="repo-a"
        />
      );

      fireEvent.click(screen.getByTestId('open-code-search-btn'));
      expect(screen.getByTestId('code-search-input')).toBeInTheDocument();

      fireEvent.keyDown(window, { key: 'Escape' });
      expect(screen.queryByTestId('code-search-input')).not.toBeInTheDocument();
      expect(windowEscSpy).not.toHaveBeenCalled();

      // Segmented Snippet | Full File switch exposes both buttons clearly
      expect(screen.getByTestId('source-snippet-mode-btn')).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByTestId('toggle-full-file-btn')).toHaveAttribute('aria-pressed', 'false');
    } finally {
      window.removeEventListener('keydown', windowEscSpy);
    }
  });

  it('defers WebGPU catalog refresh when opening ModelManagerModal with an active external provider', () => {
    const refreshSpy = vi.fn();
    render(
      <ModelManagerModal
        isOpen={true}
        onClose={vi.fn()}
        webLLM={{
          status: 'unloaded',
          progress: 0,
          progressText: 'Idle',
          currentModel: null,
          error: null,
          isWebGPUSupported: true,
          engine: null,
          loadModel: vi.fn(),
          initEngine: vi.fn(),
          generate: vi.fn(),
          generateStream: vi.fn(),
          interrupt: vi.fn(),
          unload: vi.fn(),
          refreshCatalogAndCache: refreshSpy,
        }}
        externalLLM={{
          config: {
            activeProvider: 'external',
            preset: 'ollama',
            baseUrl: 'http://localhost:11434/v1',
            apiKey: '',
            model: 'qwen2.5-coder:7b',
          },
          isActive: true,
          needsApiKey: false,
          status: 'ready',
          availableModels: ['qwen2.5-coder:7b'],
          isProbing: false,
          probeError: null,
          providerBadgeLabel: 'Ollama · qwen2.5-coder:7b',
          updateConfig: vi.fn(),
          selectPreset: vi.fn(),
          activateExternal: vi.fn(),
          deactivateExternal: vi.fn(),
          probeModels: vi.fn(),
          asWebLLMInterface: {} as any,
        }}
      />
    );

    expect(refreshSpy).not.toHaveBeenCalled();
  });
});
