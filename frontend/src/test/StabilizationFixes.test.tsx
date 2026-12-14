import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, renderHook, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StudioShell } from '../components/studio/StudioShell';
import { ResearchFeed } from '../components/studio/ResearchFeed';
import { ResearchComposer } from '../components/studio/ResearchComposer';
import { CodeDisplay } from '../components/viewer/CodeDisplay';
import { StudioTopbar } from '../components/studio/StudioTopbar';
import { ModelManagerModal } from '../components/model/ModelManagerModal';
import { ConnectRepoModal } from '../components/repo/ConnectRepoModal';
import { EvidenceInspector } from '../components/studio/EvidenceInspector';
import { apiClient, ApiHttpError } from '../services/apiClient';
import { useReActAgent } from '../hooks/useReActAgent';
import { AstCodeChunk, ChatMessage, UseWebLLMReturn } from '../types';

const sampleChunk: AstCodeChunk = {
  id: 'sessions.py:Session.send:10',
  filePath: 'src/requests/sessions.py',
  fileName: 'sessions.py',
  astNodeType: 'FunctionDef',
  identifier: 'Session.send',
  startLine: 10,
  endLine: 16,
  code: 'def send(self, request):\n    adapter = self.get_adapter(request.url)\n    return adapter.send(request)\n',
  relevanceScore: 0.96,
  language: 'python',
  repoFullName: 'requests',
};

const makeWebLLM = (overrides: Partial<UseWebLLMReturn> = {}): UseWebLLMReturn => ({
  status: 'unloaded',
  progress: 0,
  progressText: '',
  currentModel: 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC',
  error: null,
  isWebGPUSupported: true,
  engine: null,
  loadModel: vi.fn().mockResolvedValue(undefined),
  generate: vi.fn().mockResolvedValue(''),
  generateStream: vi.fn().mockResolvedValue(''),
  initEngine: vi.fn().mockResolvedValue(undefined),
  interrupt: vi.fn(),
  unload: vi.fn().mockResolvedValue(undefined),
  ...overrides,
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Application Flows & UX Stabilization Suite', () => {
  it('allows switching back to Chat tab on mobile while Code panel stays open and returns to Chat on close', async () => {
    const user = userEvent.setup();
    const originalWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 390 });

    try {
      const { rerender } = render(
        <StudioShell
          inspectorMode="closed"
          isInspectorExpanded={false}
          onSelectInspectorMode={vi.fn()}
          researchCanvas={<div data-testid="research-content">Chat Canvas</div>}
          evidenceInspector={<div data-testid="inspector-content">Code View</div>}
        />
      );

      // Opening Code panel auto-switches mobile tab to Code once
      rerender(
        <StudioShell
          inspectorMode="source"
          isInspectorExpanded={false}
          onSelectInspectorMode={vi.fn()}
          researchCanvas={<div data-testid="research-content">Chat Canvas</div>}
          evidenceInspector={<div data-testid="inspector-content">Code View</div>}
        />
      );
      expect(screen.getByTestId('inspector-content')).toBeInTheDocument();

      // User manually taps Chat tab — must stay on Chat instead of snapping back to Code
      await user.click(screen.getByTestId('mobile-tab-chat'));
      expect(screen.getByTestId('research-content')).toBeInTheDocument();

      // Tap Code tab, then close Code panel -> must return to Chat cleanly (never blank)
      await user.click(screen.getByTestId('mobile-tab-code'));
      expect(screen.getByTestId('inspector-content')).toBeInTheDocument();

      rerender(
        <StudioShell
          inspectorMode="closed"
          isInspectorExpanded={false}
          onSelectInspectorMode={vi.fn()}
          researchCanvas={<div data-testid="research-content">Chat Canvas</div>}
          evidenceInspector={<div data-testid="inspector-content">Code View</div>}
        />
      );
      expect(screen.getByTestId('research-content')).toBeInTheDocument();
    } finally {
      Object.defineProperty(window, 'innerWidth', {
        writable: true,
        configurable: true,
        value: originalWidth,
      });
    }
  });

  it('renders bold+backtick symbols as clickable buttons, system switch dividers, regex errors, and per-turn trace snapshots', async () => {
    const user = userEvent.setup();
    const onSelectChunk = vi.fn();
    const onOpenTraceAudit = vi.fn();
    const traceSnap = { timeline: [], traceBytes: new Uint8Array([1, 2, 3]), provenance: null };

    const messages: ChatMessage[] = [
      { id: 'u1', role: 'user', content: 'Where is Session.send?', timestamp: '10:00' },
      {
        id: 'a1',
        role: 'assistant',
        content: 'The core entry point is **`Session.send`** in `sessions.py`.',
        timestamp: '10:00',
        synthesisMode: 'slm',
        modelLabel: 'Qwen 1.5B',
        appliedOperators: { language: 'python', path: 'sessions.py' },
        regexError: 'unterminated character set at position 0',
        traceSnapshot: traceSnap,
        metrics: { latencyMs: 420, astNodesSearched: 1 },
      },
      {
        id: 'repo-switch-1',
        role: 'system',
        content: 'Switched to **httpx** (12 definitions loaded)',
        timestamp: '10:01',
        synthesisMode: 'system',
      },
      {
        id: 'c1',
        role: 'assistant',
        content: 'General chat reply without trace.',
        timestamp: '10:02',
        synthesisMode: 'chat',
        modelLabel: 'Qwen 1.5B',
        metrics: { latencyMs: 300, astNodesSearched: 0 },
      },
    ];

    render(
      <ResearchFeed
        messages={messages}
        chunks={[]}
        chunkCacheById={{ [sampleChunk.id]: sampleChunk }}
        status={{ state: 'Complete', currentStepMessage: 'Done', elapsedMs: 0, activeChunkCount: 0 }}
        traceAvailable={true}
        onSelectChunk={onSelectChunk}
        onSelectPrompt={vi.fn()}
        onOpenConnectRepo={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenAtlas={vi.fn()}
        onOpenTraceAudit={onOpenTraceAudit}
      />
    );

    // Bold + backtick rendered as clickable symbol from historical chunkCacheById
    const symbolBtn = screen.getByTestId(`inline-symbol-${sampleChunk.id}`);
    expect(symbolBtn).toHaveTextContent('Session.send');
    expect(symbolBtn.textContent).not.toContain('`');
    await user.click(symbolBtn);
    expect(onSelectChunk).toHaveBeenCalledWith(sampleChunk.id);

    // System divider, applied operators, and regex error banner rendered
    expect(screen.getByTestId('repo-switch-divider')).toHaveTextContent('Switched to httpx');
    expect(screen.getByTestId('applied-op-language')).toHaveTextContent('language: python');
    expect(screen.getByTestId('regex-error-banner')).toHaveTextContent('unterminated character set');

    // Only retrieval turn gets Audit Trace button (General chat does not), passing its own snapshot
    const traceBtns = screen.getAllByTestId('open-trace-audit-btn');
    expect(traceBtns).toHaveLength(1);
    await user.click(traceBtns[0]);
    expect(onOpenTraceAudit).toHaveBeenCalledWith(traceSnap);
  });

  it('highlights multi-token phrases spanning Prism HTML tags and renders full-line highlight band', () => {
    let observedMatches = -1;
    render(
      <CodeDisplay
        chunk={sampleChunk}
        searchTerm="def send"
        onMatchCountChange={(c) => {
          observedMatches = c;
        }}
        highlightLine={11}
        highlightLineNonce={1}
      />
    );

    expect(observedMatches).toBe(1);
    const marks = screen.getByTestId('code-display').querySelectorAll('mark');
    expect(marks.length).toBeGreaterThanOrEqual(2);
    expect(screen.getByTestId('code-highlight-line-band')).toBeInTheDocument();
  });

  it('toggles All Repos scope in ResearchComposer Search Options and forwards scopeMode on submit', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(
      <ResearchComposer
        status={{ state: 'Idle', currentStepMessage: 'Ready', elapsedMs: 0, activeChunkCount: 1 }}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
        activeRepoName="psf/requests"
        hasActiveRepo={true}
      />
    );

    await user.click(screen.getByTestId('search-options-toggle-btn'));
    await user.click(screen.getByTestId('scope-pill-all'));
    expect(screen.getByTestId('options-all-repos-badge')).toHaveTextContent('All Repos');

    const textarea = screen.getByTestId('chat-input-textarea');
    await user.type(textarea, 'HTTPAdapter');
    await user.click(screen.getByTestId('chat-send-btn'));

    expect(onSubmit).toHaveBeenCalledWith('/search HTTPAdapter', { scopeMode: 'all' });
  });

  it('styles generating state in StudioTopbar and disables unsafe ModelManager actions during generating / no-WebGPU', () => {
    const generatingLLM = makeWebLLM({ status: 'generating' });
    const { rerender } = render(
      <StudioTopbar
        webLLM={generatingLLM}
        agentStatus={{ state: 'Synthesizing', currentStepMessage: 'Generating...', elapsedMs: 0, activeChunkCount: 1 }}
        apiClient={{ getHealth: vi.fn().mockResolvedValue({ status: 'healthy', total_chunks: 10 }) }}
      />
    );
    expect(screen.getByTestId('model-picker-btn')).toHaveTextContent('Generating…');

    // ModelManagerModal hides Retry buttons when WebGPU is unsupported
    const noGpuLLM = makeWebLLM({
      status: 'error',
      isWebGPUSupported: false,
      error: 'WebGPU is not supported in this browser.',
    });
    rerender(<ModelManagerModal isOpen={true} onClose={vi.fn()} webLLM={noGpuLLM} />);
    expect(screen.getByTestId('model-error-recovery-banner')).toHaveTextContent(
      'WebGPU Unavailable in This Browser'
    );
    expect(screen.queryByTestId('retry-model-load-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('clean-cache-retry-btn')).not.toBeInTheDocument();
  });

  it('supports 2-step repository deletion and disables Index Repo when picked folder has 0 supported files', async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, 'getRepositories').mockResolvedValue([
      {
        id: 'demo_repo',
        name: 'demo_repo',
        path: 'data/uploaded_repos/demo_repo',
        chunksCount: 5,
        filesCount: 2,
      },
    ]);
    const onDeleteRepo = vi.fn().mockResolvedValue(undefined);
    const onExitGroup = vi.fn();

    render(
      <ConnectRepoModal
        isOpen={true}
        onClose={vi.fn()}
        onDeleteRepo={onDeleteRepo}
        activeGroupId="grp-1"
        onExitGroup={onExitGroup}
      />
    );

    const delBtn = await screen.findByTestId('delete-repo-btn-demo_repo');
    await user.click(delBtn);
    await user.click(screen.getByTestId('confirm-delete-repo-btn-demo_repo'));

    await waitFor(() => {
      expect(onDeleteRepo).toHaveBeenCalledWith('demo_repo');
      expect(screen.getByTestId('existing-repos-status-banner')).toHaveTextContent(
        'Removed repository "demo_repo"'
      );
    });

    // Groups tab shows Exit Active Group button
    await user.click(screen.getByTestId('tab-repo-groups'));
    expect(screen.getByTestId('exit-group-btn')).toBeInTheDocument();

    // Add tab disables Index Repo if folder has 0 supported files
    await user.click(screen.getByTestId('tab-add-repo'));
    const binaryFile = new File(['abc'], 'image.png', { type: 'image/png' });
    Object.defineProperty(binaryFile, 'webkitRelativePath', { value: 'assets/image.png' });
    fireEvent.change(screen.getByTestId('native-folder-input'), {
      target: { files: [binaryFile] },
    });
    expect(screen.getByTestId('trigger-index-btn')).toBeDisabled();
  });

  it('copies full file content in Full File mode and reverts with error banner when Full File fetch fails', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const fileSpy = vi
      .spyOn(apiClient, 'getRepoFileContent')
      .mockResolvedValueOnce({
        repo_id: 'requests',
        file_path: sampleChunk.filePath,
        content: '# FULL FILE\ndef send(self, request):\n    return True\n',
        total_lines: 3,
      })
      .mockRejectedValueOnce(new ApiHttpError(404, 'File missing'));

    render(
      <EvidenceInspector
        mode="source"
        onChangeMode={vi.fn()}
        onClose={vi.fn()}
        isExpanded={false}
        onToggleExpand={vi.fn()}
        chunks={[sampleChunk]}
        selectedChunkId={sampleChunk.id}
        onSelectChunk={vi.fn()}
        activeRepoId="requests"
      />
    );

    const toggleBtn = screen.getByTestId('toggle-full-file-btn');
    await user.click(toggleBtn);
    await waitFor(() => {
      expect(screen.getByTestId('code-display')).toHaveTextContent('# FULL FILE');
    });

    await user.click(screen.getByTestId('copy-code-btn'));
    expect(writeText).toHaveBeenCalledWith(
      '# FULL FILE\ndef send(self, request):\n    return True\n'
    );

    // Toggle back to snippet, then trigger failing Full File fetch
    await user.click(toggleBtn);
    await user.click(toggleBtn);
    await waitFor(() => {
      expect(screen.getByTestId('full-file-error-banner')).toHaveTextContent('HTTP 404');
      expect(toggleBtn).toHaveAttribute('aria-pressed', 'false');
    });
    expect(fileSpy).toHaveBeenCalledTimes(2);
  });

  it('supports 1-click SLM loading via split topbar pill while keeping Model Manager on the caret', async () => {
    const user = userEvent.setup();
    const onQuickLoad = vi.fn();
    const onOpenManager = vi.fn();
    const idleLLM = makeWebLLM({ status: 'unloaded', isWebGPUSupported: true });

    const { rerender } = render(
      <StudioTopbar
        webLLM={idleLLM}
        onQuickLoadWebLLM={onQuickLoad}
        onOpenModelManager={onOpenManager}
        agentStatus={{ state: 'Idle', currentStepMessage: 'Ready', elapsedMs: 0, activeChunkCount: 0 }}
        apiClient={{ getHealth: vi.fn().mockResolvedValue({ status: 'healthy', total_chunks: 10 }) }}
      />
    );

    // 1-click load on the left button directly triggers model loading without opening modal
    await user.click(screen.getByTestId('quick-load-slm-btn'));
    expect(onQuickLoad).toHaveBeenCalledTimes(1);
    expect(onOpenManager).not.toHaveBeenCalled();

    // Caret button opens Model Manager without triggering load
    await user.click(screen.getByTestId('model-picker-btn'));
    expect(onOpenManager).toHaveBeenCalledTimes(1);
    expect(onQuickLoad).toHaveBeenCalledTimes(1);

    // Once ready, clicking the left pill opens Model Manager (does not reload)
    rerender(
      <StudioTopbar
        webLLM={makeWebLLM({ status: 'ready', isWebGPUSupported: true })}
        onQuickLoadWebLLM={onQuickLoad}
        onOpenModelManager={onOpenManager}
        agentStatus={{ state: 'Idle', currentStepMessage: 'Ready', elapsedMs: 0, activeChunkCount: 0 }}
        apiClient={{ getHealth: vi.fn().mockResolvedValue({ status: 'healthy', total_chunks: 10 }) }}
      />
    );
    await user.click(screen.getByTestId('quick-load-slm-btn'));
    expect(onOpenManager).toHaveBeenCalledTimes(2);
    expect(onQuickLoad).toHaveBeenCalledTimes(1);
  });

  it('renders clean 2-tab "Chat | Code" switcher in StudioShell mobile bar', () => {
    render(
      <StudioShell
        inspectorMode="strata"
        isInspectorExpanded={false}
        onSelectInspectorMode={vi.fn()}
        researchCanvas={<div>Chat</div>}
        evidenceInspector={<div>Code</div>}
      />
    );

    expect(screen.getByTestId('mobile-tab-chat')).toHaveTextContent('Chat');
    expect(screen.getByTestId('mobile-tab-code')).toHaveTextContent('Code');
    expect(screen.queryByText(/3D Strata/i)).not.toBeInTheDocument();
  });

  it('docks a collapsible Files sidebar beside Source when Code panel is expanded fullscreen', async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, 'getRepoTree').mockResolvedValue({
      repo_id: 'requests',
      repo_name: 'psf/requests',
      total_files: 1,
      total_symbols: 1,
      tree: [
        {
          filePath: 'src/requests/sessions.py',
          fileName: 'sessions.py',
          symbolsCount: 1,
          symbols: [
            {
              id: sampleChunk.id,
              identifier: 'Session.send',
              astNodeType: 'FunctionDef',
              startLine: 10,
              endLine: 16,
            },
          ],
        },
      ],
    });

    render(
      <EvidenceInspector
        mode="source"
        onChangeMode={vi.fn()}
        onClose={vi.fn()}
        isExpanded={true}
        onToggleExpand={vi.fn()}
        chunks={[sampleChunk]}
        selectedChunkId={sampleChunk.id}
        onSelectChunk={vi.fn()}
        activeRepoId="requests"
      />
    );

    // Expanded fullscreen Source mode shows both CodeDisplay and docked Files sidebar
    expect(screen.getByTestId('code-display')).toBeInTheDocument();
    expect(screen.getByTestId('files-rail-container')).toBeInTheDocument();
    const toggleBtn = screen.getByTestId('toggle-expanded-files-btn');
    expect(toggleBtn).toHaveAttribute('aria-pressed', 'true');

    // Collapsing hides the docked Files sidebar while keeping Source open
    await user.click(toggleBtn);
    expect(screen.queryByTestId('files-rail-container')).not.toBeInTheDocument();
    expect(toggleBtn).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('code-display')).toBeInTheDocument();
  });

  it('re-switches narrow viewports to Code tab when codeFocusNonce increments, prompts SLM load in General chat, and lets active repo disconnect inside ConnectRepoModal', async () => {
    const user = userEvent.setup();
    const originalWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 390 });

    try {
      const { rerender } = render(
        <StudioShell
          inspectorMode="source"
          isInspectorExpanded={false}
          codeFocusNonce={1}
          onSelectInspectorMode={vi.fn()}
          researchCanvas={<div data-testid="research-content">Chat</div>}
          evidenceInspector={<div data-testid="inspector-content">Code</div>}
        />
      );
      // User switches back to Chat while Code panel remains open
      await user.click(screen.getByTestId('mobile-tab-chat'));
      expect(screen.getByTestId('mobile-tab-chat')).toHaveAttribute('aria-selected', 'true');

      // Subsequent citation click bumps codeFocusNonce -> switches back to Code tab
      rerender(
        <StudioShell
          inspectorMode="source"
          isInspectorExpanded={false}
          codeFocusNonce={2}
          onSelectInspectorMode={vi.fn()}
          researchCanvas={<div data-testid="research-content">Chat</div>}
          evidenceInspector={<div data-testid="inspector-content">Code</div>}
        />
      );
      expect(screen.getByTestId('mobile-tab-code')).toHaveAttribute('aria-selected', 'true');
    } finally {
      Object.defineProperty(window, 'innerWidth', {
        writable: true,
        configurable: true,
        value: originalWidth,
      });
    }

    // General chat displays inline 1-click Load prompt when SLM is unloaded
    const onLoadWebLLM = vi.fn();
    render(
      <ResearchComposer
        status={{ state: 'Idle', currentStepMessage: 'Ready', elapsedMs: 0, activeChunkCount: 0 }}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        activeMode="chat"
        webLLMStatus="unloaded"
        selectedModelLabel="Qwen 1.5B"
        onLoadWebLLM={onLoadWebLLM}
      />
    );
    expect(screen.getByTestId('general-chat-slm-notice')).toBeInTheDocument();
    await user.click(screen.getByTestId('composer-load-slm-btn'));
    expect(onLoadWebLLM).toHaveBeenCalledTimes(1);

    // ConnectRepoModal exposes Disconnect button on the active repository row
    vi.spyOn(apiClient, 'getRepositories').mockResolvedValue([
      {
        id: 'requests',
        name: 'psf/requests',
        path: 'fixtures/requests',
        chunksCount: 284,
        filesCount: 15,
      },
    ]);
    const onDisconnectRepo = vi.fn();
    const onCloseModal = vi.fn();
    render(
      <ConnectRepoModal
        isOpen={true}
        onClose={onCloseModal}
        activeRepoId="requests"
        onDisconnectRepo={onDisconnectRepo}
      />
    );
    await user.click(await screen.findByTestId('disconnect-repo-btn-requests'));
    expect(onDisconnectRepo).toHaveBeenCalledTimes(1);
    expect(onCloseModal).toHaveBeenCalledTimes(1);
  });

  it('bypasses a ready SLM in Exact/Regex modes, keeps Hybrid AI-enabled, and explains matches in-place on demand', async () => {
    const generateMock = vi.fn().mockResolvedValue('In-place explanation of `Session.send` in `sessions.py`.');
    const readyLLM = makeWebLLM({
      status: 'ready',
      generate: generateMock,
      generateStream: generateMock,
    });
    const searchMock = vi.fn().mockResolvedValue([sampleChunk]);
    const lookupMock = vi.fn().mockResolvedValue([]);

    const { result } = renderHook(() =>
      useReActAgent({
        webLLM: readyLLM,
        nemoIR: {
          wasmStatus: 'ready',
          isReady: true,
          initNemo: vi.fn(),
          searchAstChunks: searchMock,
          lookupEntity: lookupMock,
          executeWorkflow: vi.fn(),
        },
        activeRepo: {
          id: 'requests',
          name: 'psf/requests',
          path: 'fixtures/requests',
          chunksCount: 10,
          filesCount: 2,
        },
      })
    );

    // 1. Exact mode bypasses SLM & callee enrichment even though SLM is ready
    await act(async () => {
      await result.current.submitQuery('/search Session.send', { searchMode: 'exact' });
    });

    expect(generateMock).not.toHaveBeenCalled();
    expect(lookupMock).not.toHaveBeenCalled();
    const exactMsg = result.current.messages.find((m) => m.role === 'assistant' && m.searchMatcher === 'exact');
    expect(exactMsg).toBeDefined();
    expect(exactMsg?.synthesisMode).toBe('ast-search');
    expect(exactMsg?.searchQuery).toBe('Session.send');
    expect(exactMsg?.searchHits?.length).toBe(1);

    // 2. Clicking Explain explains in-place using existing searchHits (no extra search call)
    const searchCallsBeforeExplain = searchMock.mock.calls.length;
    await act(async () => {
      await result.current.explainMessage?.(exactMsg!.id);
    });

    expect(searchMock.mock.calls.length).toBe(searchCallsBeforeExplain);
    expect(generateMock).toHaveBeenCalledTimes(1);
    const explainedMsg = result.current.messages.find((m) => m.id === exactMsg!.id);
    expect(explainedMsg?.synthesisMode).toBe('slm');
    expect(explainedMsg?.content).toContain('In-place explanation');
    expect(explainedMsg?.searchHits?.length).toBe(1);

    // 3. Hybrid mode with inline "exact" quotes still invokes the SLM
    await act(async () => {
      await result.current.submitQuery('/search how does "Session.send" work', { searchMode: 'hybrid' });
    });
    expect(generateMock).toHaveBeenCalledTimes(2);
  });

  it('renders Direct Search badge, Explain action, staggered hit cards, and direct-mode composer copy', async () => {
    const user = userEvent.setup();
    const onExplainMessage = vi.fn();
    const onLoadWebLLM = vi.fn();

    const directMsg = {
      id: 'asst-exact-1',
      role: 'assistant' as const,
      content: 'Matched Session.send',
      timestamp: '10:00',
      reActState: 'Complete' as const,
      synthesisMode: 'ast-search' as const,
      searchMatcher: 'exact' as const,
      searchQuery: 'Session.send',
      searchHits: [sampleChunk],
      citedChunks: [sampleChunk.id],
    };

    const { rerender } = render(
      <ResearchFeed
        messages={[
          { id: 'u-1', role: 'user', content: '/search Session.send', timestamp: '10:00' },
          directMsg,
        ]}
        chunks={[sampleChunk]}
        status={{ state: 'Complete', currentStepMessage: 'Done', elapsedMs: 42, activeChunkCount: 1 }}
        webLLMStatus="ready"
        selectedModelLabel="Qwen 1.5B"
        onSelectChunk={vi.fn()}
        onSelectPrompt={vi.fn()}
        onExplainMessage={onExplainMessage}
        onOpenConnectRepo={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenAtlas={vi.fn()}
      />
    );

    expect(screen.getByTestId('message-mode-badge')).toHaveTextContent('Exact Match · Direct Search');
    expect(screen.queryByTestId('ast-summary-details')).not.toBeInTheDocument();
    expect(screen.getByTestId('search-hit-card-0').closest('article')).toHaveClass('emil-hit-card');

    await user.click(screen.getByTestId('explain-matches-btn'));
    expect(onExplainMessage).toHaveBeenCalledWith('asst-exact-1');

    // While streaming explanation, inline-explain-stream renders BELOW search-hit-cards
    rerender(
      <ResearchFeed
        messages={[
          { id: 'u-1', role: 'user', content: '/search Session.send', timestamp: '10:00' },
          directMsg,
        ]}
        chunks={[sampleChunk]}
        status={{ state: 'Synthesizing', currentStepMessage: 'Explaining...', elapsedMs: 100, activeChunkCount: 1 }}
        explainingMessageId="asst-exact-1"
        streamingTokens="Explaining `Session.send`..."
        webLLMStatus="ready"
        selectedModelLabel="Qwen 1.5B"
        onSelectChunk={vi.fn()}
        onSelectPrompt={vi.fn()}
        onExplainMessage={onExplainMessage}
        onOpenConnectRepo={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenAtlas={vi.fn()}
      />
    );
    const hitCardsDuringStream = screen.getByTestId('search-hit-cards');
    const streamPanel = screen.getByTestId('inline-explain-stream');
    expect(
      hitCardsDuringStream.compareDocumentPosition(streamPanel) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    // Once explained, AI explanation stays BELOW search-hit-cards (no scroll-back jump)
    rerender(
      <ResearchFeed
        messages={[
          { id: 'u-1', role: 'user', content: '/search Session.send', timestamp: '10:00' },
          {
            ...directMsg,
            synthesisMode: 'slm',
            modelLabel: 'Qwen 1.5B',
            content: 'Explained `Session.send` behavior.',
          },
        ]}
        chunks={[sampleChunk]}
        status={{ state: 'Complete', currentStepMessage: 'Done', elapsedMs: 300, activeChunkCount: 1 }}
        webLLMStatus="ready"
        selectedModelLabel="Qwen 1.5B"
        onSelectChunk={vi.fn()}
        onSelectPrompt={vi.fn()}
        onOpenConnectRepo={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenAtlas={vi.fn()}
      />
    );
    const hitCardsAfterExplain = screen.getAllByTestId('search-hit-cards');
    expect(hitCardsAfterExplain).toHaveLength(1);
    const explainCard = screen.getByTestId('direct-search-ai-explanation');
    expect(
      hitCardsAfterExplain[0].compareDocumentPosition(explainCard) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    // Unloaded SLM shows Load button in direct-search-explain-bar without duplicate upgrade bar
    rerender(
      <ResearchFeed
        messages={[
          { id: 'u-1', role: 'user', content: '/search Session.send', timestamp: '10:00' },
          directMsg,
        ]}
        chunks={[sampleChunk]}
        status={{ state: 'Complete', currentStepMessage: 'Done', elapsedMs: 42, activeChunkCount: 1 }}
        webLLMStatus="unloaded"
        isWebGPUSupported={true}
        selectedModelLabel="Qwen 1.5B"
        onSelectChunk={vi.fn()}
        onSelectPrompt={vi.fn()}
        onLoadWebLLM={onLoadWebLLM}
        onOpenConnectRepo={vi.fn()}
        onOpenFiles={vi.fn()}
        onOpenAtlas={vi.fn()}
      />
    );
    expect(screen.queryByTestId('ast-search-upgrade-bar')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('explain-load-slm-btn'));
    expect(onLoadWebLLM).toHaveBeenCalledTimes(1);

    // ResearchComposer clarifies Direct (No AI) in Options and placeholder
    render(
      <ResearchComposer
        status={{ state: 'Idle', currentStepMessage: 'Ready', elapsedMs: 0, activeChunkCount: 1 }}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        activeRepoName="psf/requests"
        hasActiveRepo={true}
      />
    );
    await user.click(screen.getByTestId('search-options-toggle-btn'));
    await user.click(screen.getByTestId('matcher-pill-exact'));
    expect(screen.getByText('Literal text · Direct (No AI)')).toBeInTheDocument();
    expect(screen.getByTestId('chat-input-textarea')).toHaveAttribute(
      'placeholder',
      'Exact text match in psf/requests (direct search, no AI)...'
    );
    await user.click(screen.getByTestId('matcher-pill-regex'));
    expect(screen.getByText('Regex pattern · Direct (No AI)')).toBeInTheDocument();
    expect(screen.getByTestId('chat-input-textarea')).toHaveAttribute(
      'placeholder',
      'Regex pattern in psf/requests (direct search, no AI)...'
    );
  });
});
