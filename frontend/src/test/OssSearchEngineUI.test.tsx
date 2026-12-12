import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, renderHook, act } from '@testing-library/react';
import { SearchHitCards } from '../components/studio/SearchHitCards';
import { ResearchComposer } from '../components/studio/ResearchComposer';
import { ResearchFeed } from '../components/studio/ResearchFeed';
import { ConnectRepoModal } from '../components/repo/ConnectRepoModal';
import { CodeDisplay } from '../components/viewer/CodeDisplay';
import { StudioTopbar } from '../components/studio/StudioTopbar';
import { useTheme, THEME_STORAGE_KEY } from '../hooks/useTheme';
import { apiClient } from '../services/apiClient';
import { resolveChunkRepoId } from '../utils/repoGroups';
import { AstCodeChunk, AgentStatus, ChatMessage, RepoGroup } from '../types';

const idleStatus: AgentStatus = {
  state: 'Idle',
  currentStepMessage: '',
  elapsedMs: 0,
  activeChunkCount: 0,
};

function makeSampleChunk(idx: number, overrides: Partial<AstCodeChunk> = {}): AstCodeChunk {
  return {
    id: `src/router.ts:handleRoute${idx}:${idx * 10}`,
    filePath: `src/router_${idx % 2}.ts`,
    fileName: `router_${idx % 2}.ts`,
    astNodeType: 'Block',
    identifier: `handleRoute${idx}`,
    startLine: idx * 10,
    endLine: idx * 10 + 4,
    code: `export function handleRoute${idx}() {\n  return "ok";\n}`,
    relevanceScore: 0.92,
    language: 'typescript',
    repoFullName: 'tiangolo/fastapi',
    matchKind: 'exact',
    matchLines: [
      {
        lineNumber: idx * 10 + 1,
        lineText: `  return handleRoute${idx}("ok");`,
        matchSpans: [[9, 20]],
      },
    ],
    ...overrides,
  };
}

describe('Open-Source Code Search Engine UI', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('SearchHitCards renders matched lines, highlights spans, expands >6 results, and jumps to exact line', () => {
    const hits = Array.from({ length: 8 }, (_, idx) => makeSampleChunk(idx + 1));
    const onSelectHit = vi.fn();

    render(
      <SearchHitCards
        hits={hits}
        matcher="exact"
        scope="group"
        groupName="Full-Stack App"
        onSelectHit={onSelectHit}
      />
    );

    const container = screen.getByTestId('search-hit-cards');
    expect(container).toHaveTextContent('8 results');
    expect(container).toHaveTextContent('2 files');
    expect(screen.getByTestId('hit-cards-group-badge')).toHaveTextContent('Group: Full-Stack App');
    expect(container).toHaveTextContent('exact match');

    // Only 6 cards initially visible + expand button
    expect(screen.getByTestId('search-hit-card-5')).toBeInTheDocument();
    expect(screen.queryByTestId('search-hit-card-6')).not.toBeInTheDocument();

    const expandBtn = screen.getByTestId('toggle-all-search-hits-btn');
    expect(expandBtn).toHaveTextContent('+2 more');
    fireEvent.click(expandBtn);
    expect(screen.getByTestId('search-hit-card-7')).toBeInTheDocument();

    // Highlighted match span <mark>
    const marks = container.querySelectorAll('mark');
    expect(marks.length).toBeGreaterThan(0);

    // Line jump callback passes (chunkId, lineNumber)
    const jumpBtn = screen.getByTestId('hit-line-jump-11');
    fireEvent.click(jumpBtn);
    expect(onSelectHit).toHaveBeenCalledWith(hits[0].id, 11);
  });

  it('ResearchComposer shows Hybrid|Exact|Regex + Repo Group chip in Codebase mode and forwards matcher options', () => {
    const onSubmit = vi.fn();
    const onOpenRepoGroups = vi.fn();
    const group: RepoGroup = {
      id: 'grp-fullstack',
      name: 'Full-Stack App',
      repoIds: ['frontend', 'backend'],
    };

    render(
      <ResearchComposer
        status={idleStatus}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
        activeRepoName="requests"
        activeGroup={group}
        onOpenRepoGroups={onOpenRepoGroups}
        hasActiveRepo={true}
      />
    );

    // Progressive-disclosure Search Options popover + active group pill
    const activeGroupPill = screen.getByTestId('composer-active-group-pill');
    expect(activeGroupPill).toHaveTextContent('Full-Stack App (2)');
    fireEvent.click(activeGroupPill);
    expect(onOpenRepoGroups).toHaveBeenCalledTimes(1);

    // Open Search Options popover to access matcher selector, scope toggle, clickable filter chips & Repo Groups
    fireEvent.click(screen.getByTestId('search-options-toggle-btn'));
    expect(screen.getByTestId('search-matcher-selector')).toBeInTheDocument();
    expect(screen.getByTestId('search-scope-selector')).toBeInTheDocument();
    expect(screen.getByTestId('search-operator-hints')).toBeInTheDocument();

    // Clicking a filter operator chip inserts it directly into the composer input
    fireEvent.click(screen.getByTestId('filter-chip-path'));
    const textarea = screen.getByTestId('chat-input-textarea') as HTMLTextAreaElement;
    expect(textarea.value).toContain('path:');

    // Default hybrid preserves single-argument onSubmit(formattedQuery)
    fireEvent.change(textarea, { target: { value: 'Session.request' } });
    fireEvent.click(screen.getByTestId('chat-send-btn'));
    expect(onSubmit).toHaveBeenCalledWith('/search Session.request');

    // Switch to Regex matcher inside Search Options popover
    fireEvent.click(screen.getByTestId('search-options-toggle-btn'));
    fireEvent.click(screen.getByTestId('matcher-pill-regex'));
    fireEvent.change(textarea, { target: { value: '/async def\\s+\\w+/' } });
    fireEvent.click(screen.getByTestId('chat-send-btn'));
    expect(onSubmit).toHaveBeenLastCalledWith('/search /async def\\s+\\w+/', {
      searchMode: 'regex',
    });

    // Hiding search options in General Chat mode
    fireEvent.click(screen.getByTestId('mode-pill-chat'));
    expect(screen.queryByTestId('search-options-toggle-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('search-matcher-selector')).not.toBeInTheDocument();
  });

  it('ResearchFeed prioritizes SearchHitCards before summary in ast-search mode and below answer in slm mode', () => {
    const hitChunk = makeSampleChunk(1, { filePath: 'app/routing.py', language: 'python' });
    const messages: ChatMessage[] = [
      { id: 'u1', role: 'user', content: 'find handleRoute1', timestamp: '10:00' },
      {
        id: 'a1',
        role: 'assistant',
        content: 'Deterministic summary text',
        timestamp: '10:00',
        synthesisMode: 'ast-search',
        searchMatcher: 'exact',
        searchScope: 'active',
        searchHits: [hitChunk],
      },
      { id: 'u2', role: 'user', content: 'explain handleRoute1', timestamp: '10:01' },
      {
        id: 'a2',
        role: 'assistant',
        content: 'AI explanation paragraph',
        timestamp: '10:01',
        synthesisMode: 'slm',
        modelLabel: 'Qwen 1.5B',
        searchMatcher: 'hybrid',
        searchScope: 'all',
        searchHits: [makeSampleChunk(2)],
      },
    ];

    const onSelectChunkLine = vi.fn();
    render(
      <ResearchFeed
        messages={messages}
        chunks={[hitChunk]}
        status={idleStatus}
        onSelectChunk={vi.fn()}
        onSelectChunkLine={onSelectChunkLine}
        onSelectPrompt={vi.fn()}
        onOpenConnectRepo={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenAtlas={vi.fn()}
      />
    );

    const cards = screen.getAllByTestId('search-hit-cards');
    expect(cards).toHaveLength(2);
    fireEvent.click(screen.getAllByTestId('hit-line-jump-11')[0]);
    expect(onSelectChunkLine).toHaveBeenCalledWith(hitChunk.id, 11);
  });

  it('ConnectRepoModal supports cloning and indexing a public GitHub URL', async () => {
    vi.spyOn(apiClient, 'getRepositories').mockResolvedValue([
      {
        id: 'psf__requests',
        name: 'psf__requests',
        path: 'backend/data/cloned_repos/psf__requests',
        chunksCount: 120,
        filesCount: 18,
      },
    ]);
    const githubSpy = vi.spyOn(apiClient, 'indexGitHubRepo').mockResolvedValue({
      repo_id: 'psf__requests',
      repo_path: 'backend/data/cloned_repos/psf__requests',
      indexed_files: 18,
      extracted_chunks: 120,
      elapsed_seconds: 1.4,
    });
    const onSelectRepo = vi.fn();

    render(
      <ConnectRepoModal
        isOpen={true}
        onClose={vi.fn()}
        onSelectRepo={onSelectRepo}
      />
    );

    // Switch to Add New Repo -> Clone GitHub URL
    const addTabBtn = await screen.findByTestId('tab-add-repo');
    fireEvent.click(addTabBtn);
    fireEvent.click(screen.getByTestId('source-mode-github-btn'));

    fireEvent.change(screen.getByTestId('github-url-input'), {
      target: { value: 'https://github.com/psf/requests' },
    });
    fireEvent.change(screen.getByTestId('github-branch-input'), {
      target: { value: 'main' },
    });
    fireEvent.click(screen.getByTestId('trigger-github-index-btn'));

    await waitFor(() => {
      expect(githubSpy).toHaveBeenCalledWith(
        'https://github.com/psf/requests',
        'main',
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      );
    });

    await waitFor(() => {
      expect(screen.getByTestId('index-success-stats')).toBeInTheDocument();
      expect(onSelectRepo).toHaveBeenCalled();
    });
  });

  it('CodeDisplay highlights non-Python TypeScript code and marks target highlightLine', () => {
    const tsChunk = makeSampleChunk(1, {
      filePath: 'src/auth.ts',
      fileName: 'auth.ts',
      language: 'typescript',
      startLine: 10,
      endLine: 13,
      code: 'export interface User {\n  id: string;\n  role: string;\n}',
    });

    const { container } = render(
      <CodeDisplay chunk={tsChunk} highlightLine={12} />
    );

    const codeEl = container.querySelector('code');
    expect(codeEl?.className).toContain('language-typescript');

    const line12 = container.querySelector('[data-line-number="12"]');
    expect(line12).toHaveAttribute('data-highlighted', 'true');
  });

  it('ConnectRepoModal creates and activates a multi-repo Group and resolveChunkRepoId resolves per-hit repos', async () => {
    vi.spyOn(apiClient, 'getRepositories').mockResolvedValue([
      { id: 'requests', name: 'psf/requests', path: 'fixtures/requests', chunksCount: 284 },
      { id: 'sample_codebase', name: 'sample_codebase', path: 'backend/sample_codebase', chunksCount: 40 },
    ]);
    const onSelectGroup = vi.fn();
    const onClose = vi.fn();

    render(
      <ConnectRepoModal
        isOpen={true}
        onClose={onClose}
        initialTab="groups"
        onSelectGroup={onSelectGroup}
      />
    );

    await screen.findByTestId('group-repo-checkbox-requests');
    fireEvent.change(screen.getByTestId('group-name-input'), {
      target: { value: 'HTTP & Sample' },
    });
    fireEvent.click(screen.getByTestId('group-repo-checkbox-requests'));
    fireEvent.click(screen.getByTestId('group-repo-checkbox-sample_codebase'));
    fireEvent.click(screen.getByTestId('create-group-btn'));

    expect(onSelectGroup).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'HTTP & Sample',
        repoIds: ['requests', 'sample_codebase'],
      })
    );
    expect(onClose).toHaveBeenCalled();

    // Per-hit Full File repo resolution inside a group vs single-repo mode
    const activeGrp: RepoGroup = {
      id: 'grp-1',
      name: 'HTTP & Sample',
      repoIds: ['requests', 'sample_codebase'],
    };
    const sampleHit = makeSampleChunk(1, { repoFullName: 'sample_codebase' });
    const reqHit = makeSampleChunk(2, { repoFullName: 'psf/requests' });
    const legacyHit = makeSampleChunk(3, { repoFullName: 'local' });
    expect(resolveChunkRepoId(sampleHit, 'requests', activeGrp)).toBe('sample_codebase');
    expect(resolveChunkRepoId(reqHit, 'sample_codebase', activeGrp)).toBe('requests');
    expect(resolveChunkRepoId(legacyHit, 'requests', activeGrp)).toBe('requests');
    expect(resolveChunkRepoId(sampleHit, 'requests', null)).toBe('requests');
  });

  it('useTheme and StudioTopbar toggle between dark and light mode and persist data-theme', () => {
    window.localStorage.removeItem(THEME_STORAGE_KEY);
    const { result } = renderHook(() => useTheme());
    expect(result.current.theme).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    act(() => {
      result.current.toggleTheme();
    });
    expect(result.current.theme).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');

    const onToggleTheme = vi.fn();
    render(
      <StudioTopbar
        webLLM={{
          status: 'unloaded',
          progress: 0,
          progressText: '',
          currentModel: null,
          error: null,
          isWebGPUSupported: true,
          engine: null,
          loadModel: vi.fn(),
          generate: vi.fn(),
          generateStream: vi.fn(),
          initEngine: vi.fn(),
          interrupt: vi.fn(),
          unload: vi.fn(),
        }}
        agentStatus={idleStatus}
        apiClient={{ getHealth: vi.fn().mockResolvedValue({ status: 'healthy', total_chunks: 10 }) }}
        theme="light"
        onToggleTheme={onToggleTheme}
      />
    );

    const toggleBtn = screen.getByTestId('theme-toggle-btn');
    expect(toggleBtn).toHaveAttribute('aria-label', 'Switch to dark mode');
    fireEvent.click(toggleBtn);
    expect(onToggleTheme).toHaveBeenCalledTimes(1);

    // Reset document back to dark for subsequent tests
    act(() => {
      result.current.setTheme('dark');
    });
  });
});
