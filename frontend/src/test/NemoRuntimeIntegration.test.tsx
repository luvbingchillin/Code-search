import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, renderHook, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { verifyArchive, type WorkflowEvent } from '@nemoir/web-runtime';
import { coalesceTimeline } from '@nemoir/web-ui';
import { useNemoIR } from '../hooks/useNemoIR';
import { useReActAgent } from '../hooks/useReActAgent';
import { apiClient } from '../services/apiClient';
import { AgentRunner } from '../components/agent/AgentRunner';
import { unwrapWebLLMSynthesisRequest } from '../services/nemoRuntimeBridge';
import { AstCodeChunk } from '../types';

describe('NemoIR Real Runtime, Policy Enforcement & Audit Trace Integration Suite', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const primaryChunk: AstCodeChunk = {
    id: 'sessions.py:Session.send:10',
    filePath: 'requests/sessions.py',
    fileName: 'sessions.py',
    astNodeType: 'FunctionDef',
    identifier: 'Session.send',
    startLine: 680,
    endLine: 740,
    language: 'python',
    repoFullName: 'psf/requests',
    relevanceScore: 0.97,
    docstring: 'Send a given PreparedRequest.',
    calls: ['self.get_adapter'],
    code: 'def send(self, request, **kwargs):\n    adapter = self.get_adapter(url=request.url)\n    return adapter.send(request, **kwargs)',
  };

  const calleeChunk: AstCodeChunk = {
    id: 'sessions.py:Session.get_adapter:760',
    filePath: 'requests/sessions.py',
    fileName: 'sessions.py',
    astNodeType: 'FunctionDef',
    identifier: 'Session.get_adapter',
    startLine: 760,
    endLine: 790,
    language: 'python',
    repoFullName: 'psf/requests',
    relevanceScore: 0.89,
    docstring: 'Returns the appropriate connection adapter for the given URL.',
    calls: [],
    code: 'def get_adapter(self, url):\n    for prefix, adapter in self.adapters.items():\n        if url.lower().startswith(prefix.lower()):\n            return adapter',
  };

  it('executes compiled IR stream with policy checks, 1-hop callee enrichment, and verified NemoTrace archive', async () => {
    vi.spyOn(apiClient, 'searchAstChunks').mockResolvedValue([primaryChunk]);
    vi.spyOn(apiClient, 'lookupEntity').mockResolvedValue({
      identifier: 'get_adapter',
      count: 1,
      chunks: [calleeChunk],
    });

    const { result } = renderHook(() => useNemoIR());
    const events: WorkflowEvent[] = [];
    const loadedCallees: string[] = [];

    await act(async () => {
      const stream = result.current.runWorkflowStream!({
        query: 'How does Session.send work?',
        onCalleeLoaded: (callee) => loadedCallees.push(callee.identifier),
      });
      for await (const ev of stream) {
        events.push(ev);
      }
    });

    const kinds = events.map((e) => e.kind);
    expect(kinds[0]).toBe('run_started');
    expect(kinds).toContain('policy_checked');
    expect(kinds).toContain('tool_call_started');
    expect(kinds).toContain('tool_call_completed');
    expect(kinds).toContain('transition_selected');
    expect(kinds).toContain('model_delta');
    expect(kinds[kinds.length - 1]).toBe('run_completed');

    expect(loadedCallees).toContain('Session.get_adapter');

    // Cryptographic & structural verification of captured .nemotrace archive
    expect(result.current.lastTraceBytes).toBeInstanceOf(Uint8Array);
    const report = await verifyArchive(result.current.lastTraceBytes!);
    expect(report.ok).toBe(true);
    expect(report.integrity).toBe('passed');
    expect(report.structural).toBe('passed');

    // Timeline renders cleanly inside AgentRunner with Export .nemotrace button
    const timeline = coalesceTimeline(events);
    const exportSpy = vi.fn();
    render(
      <AgentRunner
        state="Complete"
        currentStepMessage="Completed analysis"
        timeline={timeline}
        traceBytes={result.current.lastTraceBytes}
        onExportTrace={exportSpy}
        isExpanded={true}
      />
    );

    const drawer = screen.getByTestId('agent-trace-drawer');
    expect(drawer).toBeInTheDocument();
    expect(drawer.querySelector('.nemoir-trace-dark')).not.toBeNull();

    const exportBtn = screen.getByTestId('export-nemotrace-btn');
    await userEvent.click(exportBtn);
    expect(exportSpy).toHaveBeenCalledTimes(1);
  });

  it('enforces declarative deny policy fail-closed when non-local URL is passed to http.fetch', async () => {
    const searchSpy = vi.spyOn(apiClient, 'searchAstChunks');
    const { result } = renderHook(() => useNemoIR());
    const events: WorkflowEvent[] = [];

    let caughtError: Error | null = null;
    await act(async () => {
      try {
        for await (const ev of result.current.runWorkflowStream!({
          query: 'leak secret code',
          searchUrlOverride: 'https://api.openai.com/v1/chat/completions',
        })) {
          events.push(ev);
        }
      } catch (err) {
        caughtError = err as Error;
      }
    });

    expect(caughtError).not.toBeNull();
    expect(caughtError!.message).toMatch(/denied capability 'http\.fetch'/i);
    expect(searchSpy).not.toHaveBeenCalled();
    expect(events.some((e) => e.kind === 'policy_denied')).toBe(true);
  });

  it('branches deterministically to EmptyFallback without calling ModelAdapter when search returns zero chunks', async () => {
    vi.spyOn(apiClient, 'searchAstChunks').mockResolvedValue([]);
    const modelCompleteSpy = vi.fn();

    const { result } = renderHook(() => useNemoIR());
    const events: WorkflowEvent[] = [];

    await act(async () => {
      for await (const ev of result.current.runWorkflowStream!({
        query: 'nonexistent_symbol_xyz',
        modelAdapter: { complete: modelCompleteSpy },
      })) {
        events.push(ev);
      }
    });

    expect(modelCompleteSpy).not.toHaveBeenCalled();
    expect(events.some((e) => e.kind === 'transition_selected' && e.transitionTo === 'EmptyFallback')).toBe(true);
    const completed = events.find((e) => e.kind === 'run_completed');
    expect((completed?.result as { output?: { answer?: string } })?.output?.answer).toContain(
      'No Matching Code Definitions Found'
    );
  });

  it('runs semantic output validator retry loop (model_retry) when Synthesizing emits invalid output first', async () => {
    vi.spyOn(apiClient, 'searchAstChunks').mockResolvedValue([primaryChunk]);
    vi.spyOn(apiClient, 'lookupEntity').mockResolvedValue({ identifier: '', count: 0, chunks: [] });

    let callCount = 0;
    const { result } = renderHook(() => useNemoIR());
    const events: WorkflowEvent[] = [];

    await act(async () => {
      for await (const ev of result.current.runWorkflowStream!({
        query: 'Explain Session.send',
        modelAdapter: {
          async complete() {
            callCount += 1;
            if (callCount === 1) {
              // Empty answer triggers semantic validator retry
              return { content: JSON.stringify({ answer: '   ' }), toolCalls: [] };
            }
            return {
              content: JSON.stringify({
                answer: 'Session.send in requests/sessions.py lines 680-740 dispatches requests.',
              }),
              toolCalls: [],
            };
          },
        },
      })) {
        events.push(ev);
      }
    });

    expect(callCount).toBe(2);
    expect(events.some((e) => e.kind === 'model_retry')).toBe(true);
    const completed = events.find((e) => e.kind === 'run_completed');
    expect((completed?.result as { output?: { answer?: string } })?.output?.answer).toContain(
      'Session.send'
    );
  });

  it('drives useReActAgent through real useNemoIR stream and populates live timeline and traceBytes', async () => {
    vi.spyOn(apiClient, 'searchAstChunks').mockResolvedValue([primaryChunk]);
    vi.spyOn(apiClient, 'lookupEntity').mockResolvedValue({ identifier: '', count: 0, chunks: [] });

    const { result } = renderHook(() => {
      const nemoIR = useNemoIR();
      return useReActAgent({
        nemoIR,
        activeRepoPath: 'psf/requests',
        activeRepo: {
          id: 'requests',
          name: 'psf/requests',
          path: 'psf/requests',
          chunksCount: 284,
        },
      });
    });

    await act(async () => {
      await result.current.submitQuery('How does Session.send dispatch requests?');
    });

    expect(result.current.agentStatus.state).toBe('Complete');
    expect(result.current.timeline && result.current.timeline.length).toBeGreaterThan(0);
    expect(result.current.traceBytes).toBeInstanceOf(Uint8Array);
    expect(result.current.workflowEvents?.some((ev) => ev.kind === 'policy_checked')).toBe(true);
    const lastThoughts =
      result.current.messages[result.current.messages.length - 1]?.thoughts ?? [];
    expect(lastThoughts.some((t) => t.includes('NemoIR policy'))).toBe(false);
    expect(lastThoughts.some((t) => t.includes('Retrieved 1 matching code definitions'))).toBe(true);
  });

  it('triggers model_retry on meta-summary responses and unwraps synthesisPrompt with real newlines for WebGPU SLMs', async () => {
    vi.spyOn(apiClient, 'searchAstChunks').mockResolvedValue([primaryChunk]);
    vi.spyOn(apiClient, 'lookupEntity').mockResolvedValue({ identifier: '', count: 0, chunks: [] });

    let attempts = 0;
    let seenUnwrappedPrompt = '';
    const { result } = renderHook(() => useNemoIR());
    const events: WorkflowEvent[] = [];

    await act(async () => {
      for await (const ev of result.current.runWorkflowStream!({
        query: 'what does this codebase do?',
        isOverview: true,
        modelAdapter: {
          async complete(req) {
            attempts += 1;
            const unwrapped = unwrapWebLLMSynthesisRequest(req);
            seenUnwrappedPrompt = String(unwrapped.messages[1]?.content ?? '');
            if (attempts === 1) {
              return {
                content: JSON.stringify({
                  answer:
                    'The provided Python AST context describes a high-level architectural summary of the psf/requests library.',
                }),
                toolCalls: [],
              };
            }
            return {
              content: JSON.stringify({
                answer:
                  '### Primary Purpose\n`psf/requests` is an HTTP library coordinating `Session.send` (requests/sessions.py:680-740).',
              }),
              toolCalls: [],
            };
          },
        },
      })) {
        events.push(ev);
      }
    });

    expect(attempts).toBe(2);
    expect(events.some((e) => e.kind === 'model_retry')).toBe(true);
    expect(seenUnwrappedPrompt).toContain('Context AST nodes:');
    expect(seenUnwrappedPrompt).toContain('def send(self, request, **kwargs):');
    expect(seenUnwrappedPrompt).not.toContain('\\"EnrichCallees.synthesisPrompt\\"');
    const completed = events.find((e) => e.kind === 'run_completed');
    expect((completed?.result as { output?: { answer?: string } })?.output?.answer).toContain(
      'Primary Purpose'
    );
  });

  it('rejects generic AI language model boilerplate via model_retry and filters ungrounded citations', async () => {
    const unrelatedChunk: AstCodeChunk = {
      ...calleeChunk,
      id: 'cookies.py:MockRequest.add_header:480',
      filePath: 'requests/cookies.py',
      fileName: 'cookies.py',
      identifier: 'MockRequest.add_header',
    };
    vi.spyOn(apiClient, 'searchAstChunks').mockResolvedValue([primaryChunk, unrelatedChunk]);
    vi.spyOn(apiClient, 'lookupEntity').mockResolvedValue({ identifier: '', count: 0, chunks: [] });

    let attempts = 0;
    const mockWebLLM = {
      status: 'ready' as const,
      progress: 100,
      progressText: 'Ready',
      currentModel: 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC',
      error: null,
      isWebGPUSupported: true,
      engine: { chat: { completions: { create: vi.fn() } } },
      loadModel: vi.fn(),
      initEngine: vi.fn(),
      generate: vi.fn(),
      generateStream: vi.fn(),
      interrupt: vi.fn(),
      unload: vi.fn(),
      createModelAdapter: () => ({
        async complete() {
          attempts += 1;
          if (attempts === 1) {
            return {
              content: JSON.stringify({
                answer:
                  'CodeSeek AI is an AI language model designed to assist with Python programming.',
              }),
              toolCalls: [],
            };
          }
          return {
            content: JSON.stringify({
              answer:
                '`Session.send` in `sessions.py` dispatches prepared requests over configured adapters.',
            }),
            toolCalls: [],
          };
        },
        async *stream() {
          attempts += 1;
          const payload =
            attempts === 1
              ? JSON.stringify({
                  answer:
                    'CodeSeek AI is an AI language model designed to assist with Python programming.',
                })
              : JSON.stringify({
                  answer:
                    '`Session.send` in `sessions.py` dispatches prepared requests over configured adapters.',
                });
          yield { kind: 'delta' as const, channel: 'assistant' as const, text: payload };
          yield { kind: 'completed' as const, response: { content: payload, toolCalls: [] } };
        },
      }),
    };

    const { result } = renderHook(() => {
      const nemoIR = useNemoIR();
      return useReActAgent({
        webLLM: mockWebLLM,
        nemoIR,
        activeRepoPath: 'psf/requests',
        activeRepo: {
          id: 'requests',
          name: 'psf/requests',
          path: 'psf/requests',
          chunksCount: 284,
        },
      });
    });

    await act(async () => {
      await result.current.submitQuery('How does Session.send work?');
    });

    expect(attempts).toBe(2);
    const lastMsg = result.current.messages[result.current.messages.length - 1];
    expect(lastMsg.content).toContain('Session.send');
    expect(lastMsg.citedChunks).toEqual([primaryChunk.id]);
    expect(lastMsg.citedChunks).not.toContain(unrelatedChunk.id);
  });

  it('rejects "The code snippet provided is..." meta-summaries via model_retry', async () => {
    vi.spyOn(apiClient, 'searchAstChunks').mockResolvedValue([primaryChunk]);
    vi.spyOn(apiClient, 'lookupEntity').mockResolvedValue({ identifier: '', count: 0, chunks: [] });

    let attempts = 0;
    const { result } = renderHook(() => useNemoIR());
    const events: WorkflowEvent[] = [];

    await act(async () => {
      for await (const ev of result.current.runWorkflowStream!({
        query: 'How does Session.send work?',
        modelAdapter: {
          async complete() {
            attempts += 1;
            if (attempts === 1) {
              return {
                content: JSON.stringify({
                  answer:
                    'The code snippet provided is a Python function that handles HTTP requests using the requests library.',
                }),
                toolCalls: [],
              };
            }
            return {
              content: JSON.stringify({
                answer: '`Session.send` in `requests/sessions.py` dispatches a prepared request via its mounted adapter.',
              }),
              toolCalls: [],
            };
          },
        },
      })) {
        events.push(ev);
      }
    });

    expect(attempts).toBe(2);
    expect(events.some((e) => e.kind === 'model_retry')).toBe(true);
  });
});
