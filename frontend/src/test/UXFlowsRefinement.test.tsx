import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, renderHook, act } from '@testing-library/react';
import React from 'react';
import { useReActAgent } from '../hooks/useReActAgent';
import { CodeDisplay } from '../components/viewer/CodeDisplay';
import { ASTMetadataInspector, PYTHON_BUILTINS } from '../components/viewer/ASTMetadataInspector';
import { ResearchFeed } from '../components/studio/ResearchFeed';
import { EvidenceInspector } from '../components/studio/EvidenceInspector';
import { DEFAULT_SUGGESTIONS } from '../utils/repoSuggestions';
import { cleanDocstringSummary } from '../utils/astDistillation';
import { AgentSimulator } from '../services/agentSimulator';
import { AstCodeChunk, RepositoryItem, ChatMessage } from '../types';

describe('UX Flows & Edge Cases Refinement Suite', () => {
  const sampleRepo: RepositoryItem = {
    id: 'requests',
    name: 'psf/requests',
    path: 'C:/repos/requests',
    chunksCount: 284,
  };

  const sampleChunk: AstCodeChunk = {
    id: 'chunk-1',
    filePath: 'core/models.py',
    fileName: 'models.py',
    astNodeType: 'FunctionDef',
    identifier: 'send_request',
    startLine: 10,
    endLine: 40,
    code: 'def send_request(url):\n    val = len(url)\n    return external_dispatch(val)',
    relevanceScore: 0.95,
    calls: ['len', 'external_dispatch'],
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('1. Zero-Result Queries without Mock Hallucination', () => {
    it('outputs clean No Matching AST Nodes Found card when search returns 0 chunks', async () => {
      const mockSearch = vi.fn().mockResolvedValue([]);
      const { result } = renderHook(() =>
        useReActAgent({
          activeRepo: sampleRepo,
          nemoIR: { searchAstChunks: mockSearch } as any,
        })
      );

      await act(async () => {
        await result.current.submitQuery('non_existent_symbol_xyz');
      });

      expect(mockSearch).toHaveBeenCalled();
      const lastMsg = result.current.messages[result.current.messages.length - 1];
      expect(lastMsg.role).toBe('assistant');
      expect(lastMsg.content).toContain('No Matching AST Nodes Found');
      expect(lastMsg.content).toContain('non_existent_symbol_xyz');
      expect(lastMsg.content).not.toContain('CaseInsensitiveDict');
      expect(result.current.activeChunks).toHaveLength(0);
      expect(result.current.agentStatus.state).toBe('Complete');
    });
  });

  describe('2. New Chat and Clear Conversation', () => {
    it('clearMessages() resets message list and resets agent status to Idle', async () => {
      const mockSearch = vi.fn().mockResolvedValue([sampleChunk]);
      const { result } = renderHook(() =>
        useReActAgent({
          activeRepo: sampleRepo,
          nemoIR: { searchAstChunks: mockSearch } as any,
        })
      );

      await act(async () => {
        await result.current.submitQuery('send_request');
      });

      expect(result.current.messages.length).toBeGreaterThan(0);

      act(() => {
        result.current.clearMessages?.();
      });

      expect(result.current.messages).toHaveLength(0);
      expect(result.current.agentStatus.state).toBe('Idle');
    });

    it('addMessage() correctly appends a system notification message', () => {
      const { result } = renderHook(() =>
        useReActAgent({
          activeRepo: sampleRepo,
        })
      );

      const customMsg: ChatMessage = {
        id: 'sys-test-1',
        role: 'assistant',
        content: 'Switched repository context',
        timestamp: '12:00 PM',
      };

      act(() => {
        result.current.addMessage?.(customMsg);
      });

      expect(result.current.messages).toContainEqual(customMsg);
    });
  });

  describe('3. CodeDisplay Contextual Empty States', () => {
    it('renders "No repository connected" and connect button when hasActiveRepo is false', () => {
      const handleConnect = vi.fn();
      render(
        <CodeDisplay
          chunk={null}
          hasActiveRepo={false}
          onOpenConnectRepo={handleConnect}
        />
      );

      expect(screen.getByText(/No repository connected/i)).toBeInTheDocument();
      expect(screen.getByText(/Connect a local or GitHub repository/i)).toBeInTheDocument();

      const btn = screen.getByTestId('empty-state-connect-repo-btn');
      expect(btn).toBeInTheDocument();
      fireEvent.click(btn);
      expect(handleConnect).toHaveBeenCalledTimes(1);
    });

    it('renders "No AST definition selected" and Open Files button when hasActiveRepo is true', () => {
      const handleToggleExplorer = vi.fn();
      render(
        <CodeDisplay
          chunk={null}
          hasActiveRepo={true}
          onToggleExplorer={handleToggleExplorer}
        />
      );

      expect(screen.getByText('No AST definition selected')).toBeInTheDocument();
      expect(
        screen.getByText(/Select a source file or symbol from the Files rail/i)
      ).toBeInTheDocument();

      const btn = screen.getByTestId('empty-state-open-explorer-btn');
      expect(btn).toBeInTheDocument();
      expect(btn).toHaveTextContent('Open Files');
      fireEvent.click(btn);
      expect(handleToggleExplorer).toHaveBeenCalledTimes(1);
    });
  });

  describe('4. ASTMetadataInspector Python Built-ins & Visual Feedback', () => {
    it('verifies common Python standard library built-ins set', () => {
      expect(PYTHON_BUILTINS.has('len')).toBe(true);
      expect(PYTHON_BUILTINS.has('str')).toBe(true);
      expect(PYTHON_BUILTINS.has('isinstance')).toBe(true);
      expect(PYTHON_BUILTINS.has('open')).toBe(true);
      expect(PYTHON_BUILTINS.has('external_dispatch')).toBe(false);
    });

    it('renders built-in functions as non-clickable badges with (built-in) label', () => {
      render(
        <ASTMetadataInspector
          chunk={sampleChunk}
          isOpen={true}
          onClose={vi.fn()}
        />
      );

      const builtinBadge = screen.getByTestId('call-builtin-len');
      expect(builtinBadge).toBeInTheDocument();
      expect(builtinBadge).toHaveTextContent('len');
      expect(builtinBadge).toHaveTextContent('built-in');
      expect(builtinBadge.tagName).toBe('SPAN');
    });

    it('renders non-builtin calls as clickable buttons and shows warning if not found locally', async () => {
      const mockSelectCall = vi.fn().mockResolvedValue(false);
      render(
        <ASTMetadataInspector
          chunk={sampleChunk}
          isOpen={true}
          onClose={vi.fn()}
          onSelectCall={mockSelectCall}
        />
      );

      const callBtn = screen.getByTestId('call-badge-external_dispatch');
      expect(callBtn).toBeInTheDocument();

      await act(async () => {
        fireEvent.click(callBtn);
      });

      expect(mockSelectCall).toHaveBeenCalledWith('external_dispatch');

      const notice = await screen.findByTestId('external-call-notice');
      expect(notice).toBeInTheDocument();
      expect(notice).toHaveTextContent(
        "External symbol 'external_dispatch' is not defined in this repository."
      );
    });
  });

  describe('5. ResearchFeed Historical Citation Formatting and Selection', () => {
    it('renders citation button and triggers onSelectChunk when clicked', () => {
      const handleSelectChunk = vi.fn();
      const messages: ChatMessage[] = [
        {
          id: 'msg-1',
          role: 'assistant',
          content: 'Here is your analysis',
          timestamp: '10:00 AM',
          citedChunks: ['historical_file.py:legacy_function:45'],
        },
      ];

      render(
        <ResearchFeed
          messages={messages}
          chunks={[]}
          status={{ state: 'Complete', currentStepMessage: 'Done', elapsedMs: 10, activeChunkCount: 0 }}
          onSelectChunk={handleSelectChunk}
          onSelectPrompt={vi.fn()}
          onOpenConnectRepo={vi.fn()}
          onOpenFiles={vi.fn()}
          onOpenAtlas={vi.fn()}
        />
      );

      const citationBtn = screen.getByTestId(
        'chunk-citation-historical_file.py:legacy_function:45'
      );
      expect(citationBtn).toBeInTheDocument();
      expect(citationBtn).toHaveTextContent('legacy_function');
      expect(citationBtn).toHaveTextContent('historical_file.py');

      fireEvent.click(citationBtn);
      expect(handleSelectChunk).toHaveBeenCalledWith(
        'historical_file.py:legacy_function:45'
      );
    });
  });

  describe('6. ResearchFeed Empty Studio Briefing', () => {
    it('renders clean starter briefing when message list is empty', () => {
      render(
        <ResearchFeed
          messages={[]}
          chunks={[]}
          status={{ state: 'Idle', currentStepMessage: 'Ready', elapsedMs: 0, activeChunkCount: 0 }}
          onSelectChunk={vi.fn()}
          onSelectPrompt={vi.fn()}
          onOpenConnectRepo={vi.fn()}
          onOpenFiles={vi.fn()}
          onOpenAtlas={vi.fn()}
        />
      );

      const briefing = screen.getByTestId('studio-empty-briefing');
      expect(briefing).toBeInTheDocument();
      expect(briefing).toHaveTextContent('CodeSeek AI');
      expect(screen.getByTestId('briefing-connect-repo-btn')).toBeInTheDocument();
    });
  });

  describe('7. Explicit Mode Tagging & Mode Clarity UI', () => {
    it('tags offline workflow answers as ast-search without appending repetitive markdown blockquotes', async () => {
      const mockSearch = vi.fn().mockResolvedValue([sampleChunk]);
      const { result } = renderHook(() =>
        useReActAgent({
          activeRepo: sampleRepo,
          nemoIR: { searchAstChunks: mockSearch } as any,
        })
      );

      await act(async () => {
        await result.current.submitQuery('query one');
      });

      const firstMsg = result.current.messages[result.current.messages.length - 1];
      expect(firstMsg.synthesisMode).toBe('ast-search');
      expect(firstMsg.content).not.toContain('Click **WebLLM: Offline -> Click to Load**');
    });

    it('renders explicit AST Search vs WebGPU badges and 1-click Load CTA in ResearchFeed', () => {
      const handleLoad = vi.fn();
      render(
        <ResearchFeed
          messages={[
            {
              id: 'u1',
              role: 'user',
              content: 'Where is Session.send?',
              timestamp: '10:00',
            },
            {
              id: 'a1',
              role: 'assistant',
              content: 'Found `Session.send` in `sessions.py`.',
              timestamp: '10:01',
              synthesisMode: 'ast-search',
            },
            {
              id: 'a2',
              role: 'assistant',
              content: 'Session.send dispatches prepared requests via adapters.',
              timestamp: '10:02',
              synthesisMode: 'slm',
              modelLabel: 'Qwen 3B',
            },
          ]}
          chunks={[sampleChunk]}
          status={{ state: 'Complete', currentStepMessage: 'Done', elapsedMs: 10, activeChunkCount: 1 }}
          onSelectChunk={vi.fn()}
          onSelectPrompt={vi.fn()}
          onOpenConnectRepo={vi.fn()}
          onOpenFiles={vi.fn()}
          onOpenAtlas={vi.fn()}
          webLLMStatus="unloaded"
          selectedModelLabel="Qwen 3B"
          onLoadWebLLM={handleLoad}
        />
      );

      const badges = screen.getAllByTestId('message-mode-badge');
      expect(badges[0]).toHaveTextContent('Codebase AST · No SLM');
      expect(badges[1]).toHaveTextContent('Qwen 3B · Codebase RAG');

      const loadBtn = screen.getByTestId('inline-load-slm-btn');
      expect(loadBtn).toHaveTextContent('Load Qwen 3B');
      fireEvent.click(loadBtn);
      expect(handleLoad).toHaveBeenCalledTimes(1);
    });
  });

  describe('8. Disconnected Onboarding Suggestions & About Intent', () => {
    it('provides actionable suggestions when disconnected', () => {
      expect(DEFAULT_SUGGESTIONS).toContain('Connect psf/requests (HTTP library)');
      expect(DEFAULT_SUGGESTIONS).toContain('What is CodeSeek AI?');
    });

    it('answers "What is CodeSeek AI?" gracefully without throwing repository gating warning', async () => {
      const { result } = renderHook(() =>
        useReActAgent({
          activeRepo: null,
        })
      );

      await act(async () => {
        await result.current.submitQuery('What is CodeSeek AI?');
      });

      const lastMsg = result.current.messages[result.current.messages.length - 1];
      expect(lastMsg.role).toBe('assistant');
      expect(lastMsg.content).toContain('About CodeSeek AI');
      expect(lastMsg.content).not.toContain('No Active Repository Connected');
      expect(lastMsg.citedChunks).toEqual([]);
      expect(result.current.agentStatus.state).toBe('Idle');
    });

    it('routes expanded CodeSeek AI questions and greetings without invoking AST vector search', async () => {
      const mockSearch = vi.fn().mockResolvedValue([sampleChunk]);
      const { result } = renderHook(() =>
        useReActAgent({
          activeRepo: sampleRepo,
          nemoIR: { searchAstChunks: mockSearch } as any,
        })
      );

      await act(async () => {
        await result.current.submitQuery('What can CodeSeek AI do?');
      });
      const aboutReply = result.current.messages[result.current.messages.length - 1];
      expect(aboutReply.content).toContain('About CodeSeek AI');
      expect(aboutReply.citedChunks).toEqual([]);

      await act(async () => {
        await result.current.submitQuery('hello!');
      });
      const greetReply = result.current.messages[result.current.messages.length - 1];
      expect(greetReply.content).toContain('psf/requests');
      expect(greetReply.citedChunks).toEqual([]);
      expect(mockSearch).not.toHaveBeenCalled();
    });
  });

  describe('9. EvidenceInspector Definition Trail Selector', () => {
    it('switches active definition cleanly via definition-trail-select when multiple chunks are loaded', () => {
      const handleSelect = vi.fn();
      const chunks: AstCodeChunk[] = [
        { ...sampleChunk, id: 'c1', identifier: 'func1' },
        { ...sampleChunk, id: 'c2', identifier: 'func2' },
        { ...sampleChunk, id: 'c3', identifier: 'func3' },
      ];

      render(
        <EvidenceInspector
          mode="source"
          onChangeMode={vi.fn()}
          onClose={vi.fn()}
          isExpanded={false}
          onToggleExpand={vi.fn()}
          chunks={chunks}
          selectedChunkId="c1"
          onSelectChunk={handleSelect}
        />
      );

      const trailSelect = screen.getByTestId('definition-trail-select') as HTMLSelectElement;
      expect(trailSelect.options).toHaveLength(3);
      fireEvent.change(trailSelect, { target: { value: 'c2' } });
      expect(handleSelect).toHaveBeenCalledWith('c2');
    });
  });

  describe('10. Codebase Architectural Overview Queries', () => {
    it('gates "what does this code base do" when no repository is connected', async () => {
      const { result } = renderHook(() =>
        useReActAgent({
          activeRepo: null,
          initialChunks: [],
        })
      );

      await act(async () => {
        await result.current.submitQuery('what does this code base do');
      });

      const lastMsg = result.current.messages[result.current.messages.length - 1];
      expect(lastMsg.role).toBe('assistant');
      expect(lastMsg.content).toMatch(/No Active Repository Connected/i);
    });

    it('synthesizes architectural overview for psf/requests when connected', async () => {
      const requestsChunks: AstCodeChunk[] = [
        {
          id: 'sessions.py:Session:356',
          filePath: 'sessions.py',
          fileName: 'sessions.py',
          astNodeType: 'ClassDef',
          identifier: 'Session',
          startLine: 356,
          endLine: 816,
          code: 'class Session: pass',
          relevanceScore: 0.95,
          repoFullName: 'psf/requests',
        },
        {
          id: 'adapters.py:HTTPAdapter:167',
          filePath: 'adapters.py',
          fileName: 'adapters.py',
          astNodeType: 'ClassDef',
          identifier: 'HTTPAdapter',
          startLine: 167,
          endLine: 610,
          code: 'class HTTPAdapter: pass',
          relevanceScore: 0.91,
          repoFullName: 'psf/requests',
        },
      ];

      const mockSearch = vi.fn().mockResolvedValue(requestsChunks);
      const { result } = renderHook(() =>
        useReActAgent({
          activeRepo: sampleRepo,
          nemoIR: { searchAstChunks: mockSearch } as any,
        })
      );

      await act(async () => {
        await result.current.submitQuery('what does this code base do');
      });

      const lastMsg = result.current.messages[result.current.messages.length - 1];
      expect(lastMsg.role).toBe('assistant');
      expect(lastMsg.content).toContain('Architectural Overview: **psf/requests**');
      expect(lastMsg.content).toContain('Session');
      expect(lastMsg.content).toContain('HTTPAdapter');
      expect(result.current.agentStatus.state).toBe('Complete');
      expect(lastMsg.citedChunks).toContain('sessions.py:Session:356');
    });

    it('synthesizes architectural overview for "what is this codebase about"', async () => {
      const requestsChunks: AstCodeChunk[] = [
        {
          id: 'sessions.py:Session:356',
          filePath: 'sessions.py',
          fileName: 'sessions.py',
          astNodeType: 'ClassDef',
          identifier: 'Session',
          startLine: 356,
          endLine: 816,
          code: 'class Session: pass',
          relevanceScore: 0.95,
          repoFullName: 'psf/requests',
        },
      ];

      const mockSearch = vi.fn().mockResolvedValue(requestsChunks);
      const { result } = renderHook(() =>
        useReActAgent({
          activeRepo: sampleRepo,
          nemoIR: { searchAstChunks: mockSearch } as any,
        })
      );

      await act(async () => {
        await result.current.submitQuery('what is this codebase about');
      });

      const lastMsg = result.current.messages[result.current.messages.length - 1];
      expect(lastMsg.role).toBe('assistant');
      expect(lastMsg.content).toContain('Architectural Overview: **psf/requests**');
      expect(lastMsg.content).toContain('Session');
      expect(result.current.agentStatus.state).toBe('Complete');
    });

    it('synthesizes architectural overview for "/overview"', async () => {
      const requestsChunks: AstCodeChunk[] = [
        {
          id: 'sessions.py:Session:356',
          filePath: 'sessions.py',
          fileName: 'sessions.py',
          astNodeType: 'ClassDef',
          identifier: 'Session',
          startLine: 356,
          endLine: 816,
          code: 'class Session: pass',
          relevanceScore: 0.95,
          repoFullName: 'psf/requests',
        },
      ];

      const mockSearch = vi.fn().mockResolvedValue(requestsChunks);
      const { result } = renderHook(() =>
        useReActAgent({
          activeRepo: sampleRepo,
          nemoIR: { searchAstChunks: mockSearch } as any,
        })
      );

      await act(async () => {
        await result.current.submitQuery('/overview');
      });

      const lastMsg = result.current.messages[result.current.messages.length - 1];
      expect(lastMsg.role).toBe('assistant');
      expect(lastMsg.content).toContain('Architectural Overview: **psf/requests**');
    });
  });

  describe('11. ResearchFeed Reasoning Accordion Collapsed By Default', () => {
    it('renders reasoning <think> blocks collapsed inside thought-accordion and toggles open cleanly', () => {
      render(
        <ResearchFeed
          messages={[
            {
              id: 'm-think',
              role: 'assistant',
              content: 'Session.send dispatches requests.',
              thoughts: ['Inspecting Session.send callees.'],
              timestamp: '14:00',
            },
          ]}
          chunks={[]}
          status={{ state: 'Complete', currentStepMessage: 'Done', elapsedMs: 10, activeChunkCount: 0 }}
          onSelectChunk={vi.fn()}
          onSelectPrompt={vi.fn()}
          onOpenConnectRepo={vi.fn()}
          onOpenFiles={vi.fn()}
          onOpenAtlas={vi.fn()}
        />
      );

      const accordion = screen.getByTestId('thought-accordion') as HTMLDetailsElement;
      expect(accordion.open).toBe(false);
      expect(accordion).toHaveTextContent('Inspecting Session.send callees.');
    });
  });

  describe('12. Non-Blocking Fallback Queries While WebLLM is Warming Up', () => {
    it('serves live AST search + deterministic summary immediately while webLLM.status is loading instead of blocking', async () => {
      const mockSearch = vi.fn().mockResolvedValue([sampleChunk]);
      const loadingWebLLM = {
        status: 'loading' as const,
        progress: 42,
        progressText: 'Fetching param shard 3/8',
        currentModel: 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC',
        error: null,
        isWebGPUSupported: true,
        engine: null,
        loadModel: vi.fn(),
        initEngine: vi.fn(),
        generate: vi.fn(),
        generateStream: vi.fn(),
        interrupt: vi.fn(),
        unload: vi.fn(),
      };

      const { result } = renderHook(() =>
        useReActAgent({
          activeRepo: sampleRepo,
          webLLM: loadingWebLLM,
          nemoIR: { searchAstChunks: mockSearch } as any,
        })
      );

      await act(async () => {
        await result.current.submitQuery('Where is Session.send defined?');
      });

      // Live AST retrieval still executes cleanly, while WebLLM neural generation is skipped until Ready
      expect(mockSearch).toHaveBeenCalledTimes(1);
      expect(loadingWebLLM.generate).not.toHaveBeenCalled();

      const lastMsg = result.current.messages[result.current.messages.length - 1];
      expect(lastMsg.role).toBe('assistant');
      expect(lastMsg.content).toContain('WebLLM is still loading (42%)');
      expect(result.current.agentStatus.state).toBe('Complete');
    });
  });

  describe('13. Clean Sphinx Docstring Summaries & Hidden Comment Markers', () => {
    it('strips Sphinx :param, :rtype, .. deprecated::, and >>> doctests from summaries', () => {
      const requestDoc = `A user-created :class:\`Request <Request>\` object.
Used to prepare a :class:\`~requests.PreparedRequest\`.

:param method: HTTP method to use.
Basic Usage::

>>> import requests`;

      expect(cleanDocstringSummary(requestDoc, 'Class')).toBe(
        'A user-created `Request` object. Used to prepare a `PreparedRequest`.'
      );
      expect(cleanDocstringSummary(':rtype: str', 'Function')).toBe('Function');

      const sim = new AgentSimulator();
      const summary = sim.formatDeterministicSummary('digest header', [
        {
          id: 'auth.py:build_digest_header:126',
          filePath: 'auth.py',
          fileName: 'auth.py',
          astNodeType: 'FunctionDef',
          identifier: 'HTTPDigestAuth.build_digest_header',
          startLine: 126,
          endLine: 234,
          code: 'def build_digest_header(self): pass',
          relevanceScore: 0.9,
          docstring: ':rtype: str',
        },
      ]);
      expect(summary).not.toContain(':rtype:');
      expect(summary).not.toContain('Purpose:');
    });

    it('hides HTML marker comments and renders horizontal dividers cleanly in ResearchFeed', () => {
      render(
        <ResearchFeed
          messages={[
            {
              id: 'm1',
              role: 'assistant',
              content: '### Key Code Definitions<!-- Key AST Definitions -->\n\n---\n\nClean body text.',
              timestamp: '14:00',
            },
          ]}
          chunks={[]}
          status={{ state: 'Complete', currentStepMessage: 'Done', elapsedMs: 10, activeChunkCount: 0 }}
          onSelectChunk={vi.fn()}
          onSelectPrompt={vi.fn()}
          onOpenConnectRepo={vi.fn()}
          onOpenFiles={vi.fn()}
          onOpenAtlas={vi.fn()}
        />
      );

      expect(screen.getByText('Key Code Definitions')).toBeInTheDocument();
      expect(document.body.textContent).not.toContain('<!--');
      expect(document.body.textContent).not.toContain('---');
    });
  });
});
