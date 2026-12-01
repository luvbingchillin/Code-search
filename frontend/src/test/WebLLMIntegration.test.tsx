import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderHook } from '@testing-library/react';
import { useWebLLM, DEFAULT_MODEL, checkWebGPUSupport } from '../hooks/useWebLLM';
import { useReActAgent } from '../hooks/useReActAgent';
import { ResearchFeed } from '../components/studio/ResearchFeed';
import { ResearchComposer } from '../components/studio/ResearchComposer';
import App from '../App';
import * as webllm from '@mlc-ai/web-llm';

function createMockEngine(options?: {
  shouldFailGenerate?: boolean;
  tokens?: string[];
}) {
  const tokenStream = options?.tokens ?? [
    'Qwen2.5-Coder',
    ' ',
    'analyzed',
    ' ',
    'the',
    ' ',
    'AST',
    ' ',
    'chunks',
    '.',
  ];

  return {
    chat: {
      completions: {
        create: vi.fn(async ({ stream }: any) => {
          if (options?.shouldFailGenerate) {
            throw new Error('WebGPU pipeline execution error during inference');
          }
          if (stream) {
            return (async function* () {
              for (const token of tokenStream) {
                await new Promise((r) => setTimeout(r, 8));
                yield { choices: [{ delta: { content: token } }] };
              }
            })();
          }
          return {
            choices: [{ message: { content: tokenStream.join('') } }],
          };
        }),
      },
    },
    reload: vi.fn(async (id: string) => {
      if (id) mockCachedIds.add(id);
    }),
    unload: vi.fn().mockResolvedValue(undefined),
    interruptGenerate: vi.fn().mockResolvedValue(undefined),
  };
}

let mockEngineInstance = createMockEngine();
const mockCachedIds = new Set<string>();

vi.mock('@mlc-ai/web-llm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@mlc-ai/web-llm')>();
  return {
    ...actual,
    CreateWebWorkerMLCEngine: vi.fn(),
    hasModelInCache: vi.fn(),
    deleteModelAllInfoInCache: vi.fn(),
  };
});

describe('WebLLM Edge Inference & NemoIR Session Lifecycle Suite', () => {
  const originalGpu = (navigator as any).gpu;

  beforeEach(() => {
    vi.clearAllMocks();
    mockCachedIds.clear();
    mockEngineInstance = createMockEngine();

    vi.mocked(webllm.hasModelInCache).mockImplementation(async (modelId: string) => {
      return mockCachedIds.has(modelId);
    });

    vi.mocked(webllm.deleteModelAllInfoInCache).mockImplementation(async (modelId: string) => {
      mockCachedIds.delete(modelId);
    });

    vi.mocked(webllm.CreateWebWorkerMLCEngine).mockImplementation(
      async (_worker: any, modelId: string | string[], config?: any) => {
        const id = Array.isArray(modelId) ? modelId[0] : modelId;
        if (config?.initProgressCallback) {
          config.initProgressCallback({
            progress: 0.1,
            timeElapsed: 0.2,
            text: `Allocating memory for ${id}...`,
          });
          config.initProgressCallback({
            progress: 0.5,
            timeElapsed: 0.8,
            text: `Fetching model weights for ${id}...`,
          });
          config.initProgressCallback({
            progress: 0.9,
            timeElapsed: 1.4,
            text: 'Compiling WebGPU shaders...',
          });
          config.initProgressCallback({
            progress: 1.0,
            timeElapsed: 1.6,
            text: `WebLLM ready: ${id}`,
          });
        }
        mockCachedIds.add(id);
        return mockEngineInstance as any;
      }
    );

    Object.defineProperty(navigator, 'gpu', {
      value: originalGpu ?? {
        requestAdapter: vi.fn().mockResolvedValue({
          requestDevice: vi.fn().mockResolvedValue({}),
        }),
      },
      writable: true,
      configurable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(navigator, 'gpu', {
      value: originalGpu,
      writable: true,
      configurable: true,
    });
  });

  // =========================================================================
  // 1. Model Configuration & createWebllmSession Initialization Logic
  // =========================================================================
  describe('1. Model Configuration & createWebllmSession Lifecycle', () => {
    it('configures Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC as default target and exposes curated catalog', () => {
      expect(DEFAULT_MODEL).toBe('Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC');

      const { result } = renderHook(() => useWebLLM());
      expect(result.current.currentModel).toBe('Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC');
      expect(result.current.status).toBe('unloaded');
      expect(result.current.models?.length).toBeGreaterThanOrEqual(6);
    });

    it('initializes WebLLM via createWebllmSession worker and transitions lifecycle to ready', async () => {
      const { result } = renderHook(() => useWebLLM());

      await act(async () => {
        await result.current.initEngine();
      });

      expect(webllm.CreateWebWorkerMLCEngine).toHaveBeenCalledWith(
        expect.anything(),
        'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC',
        expect.objectContaining({
          initProgressCallback: expect.any(Function),
        })
      );

      expect(result.current.status).toBe('ready');
      expect(result.current.progress).toBe(100);
      expect(result.current.progressText).toContain('Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC');
      expect(result.current.engine).toBeDefined();
    });

    it('supports custom model ID loading via loadModel (7B / Llama / Phi)', async () => {
      const { result } = renderHook(() => useWebLLM());

      await act(async () => {
        await result.current.loadModel('Qwen2.5-Coder-7B-Instruct-q4f16_1-MLC');
      });

      expect(webllm.CreateWebWorkerMLCEngine).toHaveBeenCalledWith(
        expect.anything(),
        'Qwen2.5-Coder-7B-Instruct-q4f16_1-MLC',
        expect.anything()
      );
      expect(result.current.currentModel).toBe('Qwen2.5-Coder-7B-Instruct-q4f16_1-MLC');
      expect(result.current.status).toBe('ready');
    });

    it('unloads active model and reloads cleanly via switchModel when switching SLMs', async () => {
      const { result } = renderHook(() => useWebLLM());

      await act(async () => {
        await result.current.initEngine();
      });
      expect(webllm.CreateWebWorkerMLCEngine).toHaveBeenCalledTimes(1);

      await act(async () => {
        await result.current.loadModel('Llama-3.2-3B-Instruct-q4f16_1-MLC');
      });

      expect(mockEngineInstance.unload).toHaveBeenCalled();
      expect(mockEngineInstance.reload).toHaveBeenCalledWith(
        'Llama-3.2-3B-Instruct-q4f16_1-MLC'
      );
      expect(result.current.currentModel).toBe('Llama-3.2-3B-Instruct-q4f16_1-MLC');
      expect(result.current.status).toBe('ready');
    });
  });

  // =========================================================================
  // 2. Progress Tracking during Model Load
  // =========================================================================
  describe('2. Progress Tracking during Model Load', () => {
    it('tracks incremental progress reports and updates progress and progressText', async () => {
      vi.mocked(webllm.CreateWebWorkerMLCEngine).mockImplementation(
        async (_worker: any, _modelId: any, config?: any) => {
          if (config?.initProgressCallback) {
            config.initProgressCallback({
              progress: 0.15,
              timeElapsed: 0.5,
              text: 'Allocating model buffer...',
            });
            config.initProgressCallback({
              progress: 0.45,
              timeElapsed: 1.2,
              text: 'Streaming model weights...',
            });
            config.initProgressCallback({
              progress: 0.85,
              timeElapsed: 2.1,
              text: 'Compiling WebGPU pipeline...',
            });
          }
          return mockEngineInstance as any;
        }
      );

      const { result } = renderHook(() => useWebLLM());

      await act(async () => {
        await result.current.initEngine();
      });

      expect(result.current.progress).toBe(100);
      expect(result.current.progressText).toContain('WebLLM ready');
    });

    it('normalizes fractional progress (0.0 to 1.0) and percentage progress (> 1.0) correctly', async () => {
      let capturedCallback: any;
      vi.mocked(webllm.CreateWebWorkerMLCEngine).mockImplementation(
        async (_worker: any, _modelId: any, config?: any) => {
          capturedCallback = config?.initProgressCallback;
          return mockEngineInstance as any;
        }
      );

      const { result } = renderHook(() => useWebLLM());

      let initPromise: Promise<void>;
      act(() => {
        initPromise = result.current.initEngine();
      });

      await waitFor(() => {
        expect(capturedCallback).toBeTypeOf('function');
      });

      act(() => {
        capturedCallback({ progress: 0.35, timeElapsed: 0.2, text: '35% loaded' });
      });
      expect(result.current.progress).toBe(35);
      expect(result.current.progressText).toBe('35% loaded');

      act(() => {
        capturedCallback({ progress: 80, timeElapsed: 0.8, text: '80% shaders built' });
      });
      expect(result.current.progress).toBe(80);
      expect(result.current.progressText).toBe('80% shaders built');

      await act(async () => {
        await initPromise!;
      });
    });
  });

  // =========================================================================
  // 3. Streaming Chat Completion, Token Delivery & Reasoning Guardrails
  // =========================================================================
  describe('3. Streaming Chat Completion & Reasoning Sanitization', () => {
    it('streams tokens chunk-by-chunk and returns full accumulated response', async () => {
      const customTokens = ['def ', 'search_ast', '(query: ', 'str) -> ', 'list:'];
      mockEngineInstance = createMockEngine({ tokens: customTokens });

      const { result } = renderHook(() => useWebLLM());

      await act(async () => {
        await result.current.initEngine();
      });

      const receivedDeltas: string[] = [];
      const receivedAccumulated: string[] = [];

      let finalResult = '';
      await act(async () => {
        finalResult = await result.current.generate(
          'Implement AST search function',
          (delta, acc) => {
            receivedDeltas.push(delta);
            receivedAccumulated.push(acc);
          }
        );
      });

      expect(receivedDeltas).toEqual(customTokens);
      expect(finalResult).toBe('def search_ast(query: str) -> list:');
      expect(receivedAccumulated[receivedAccumulated.length - 1]).toBe(
        'def search_ast(query: str) -> list:'
      );
      expect(result.current.status).toBe('ready');
    });

    it('strips <think>...</think> blocks emitted by reasoning models during streaming', async () => {
      mockEngineInstance = createMockEngine({
        tokens: ['<think>internal', ' chain of thought', '</think>', 'Clean ', 'AST ', 'summary.'],
      });

      const { result } = renderHook(() => useWebLLM());
      await act(async () => {
        await result.current.loadModel('Qwen3-1.7B-q4f16_1-MLC');
      });

      const emitted: string[] = [];
      let finalOut = '';
      await act(async () => {
        finalOut = await result.current.generate('Explain routing', (d) => emitted.push(d));
      });

      expect(emitted.join('')).not.toContain('<think>');
      expect(finalOut).toBe('Clean AST summary.');
    });

    it('supports generateStream alias for streaming token delivery', async () => {
      const { result } = renderHook(() => useWebLLM());

      await act(async () => {
        await result.current.initEngine();
      });

      const chunks: string[] = [];
      let output = '';

      await act(async () => {
        output = await result.current.generateStream!(
          'Find authentication handler',
          (chunk) => chunks.push(chunk)
        );
      });

      expect(chunks.length).toBeGreaterThan(0);
      expect(output).toBe(chunks.join(''));
      expect(result.current.status).toBe('ready');
    });

    it('transitions status through generating and reverts to ready upon completion', async () => {
      const { result } = renderHook(() => useWebLLM());

      await act(async () => {
        await result.current.initEngine();
      });

      expect(result.current.status).toBe('ready');

      let genPromise: Promise<string>;
      act(() => {
        genPromise = result.current.generate('Query AST');
      });

      expect(result.current.status).toBe('generating');

      await act(async () => {
        await genPromise!;
      });

      expect(result.current.status).toBe('ready');
    });
  });

  // =========================================================================
  // 4. WebGPU Capability Detection, Cache Management & Recovery
  // =========================================================================
  describe('4. WebGPU Capability Detection, Cache Operations & Recovery', () => {
    it('detects WebGPU capability when navigator.gpu is present', () => {
      const support = checkWebGPUSupport();
      expect(support.supported).toBe(true);

      const { result } = renderHook(() => useWebLLM());
      expect(result.current.isWebGPUSupported).toBe(true);
      expect(result.current.error).toBeNull();
    });

    it('sets error state and provides clear user feedback when navigator.gpu is absent', () => {
      Object.defineProperty(navigator, 'gpu', {
        value: undefined,
        writable: true,
        configurable: true,
      });

      const support = checkWebGPUSupport();
      expect(support.supported).toBe(false);
      expect(support.reason).toContain('WebGPU is not supported');

      const { result } = renderHook(() => useWebLLM());
      expect(result.current.status).toBe('error');
      expect(result.current.isWebGPUSupported).toBe(false);
      expect(result.current.error).toContain('WebGPU is not supported');
      expect(result.current.progressText).toContain('WebGPU unavailable');
    });

    it('rejects initEngine with error if WebGPU is absent', async () => {
      Object.defineProperty(navigator, 'gpu', {
        value: undefined,
        writable: true,
        configurable: true,
      });

      const { result } = renderHook(() => useWebLLM());

      await expect(
        act(async () => {
          await result.current.initEngine();
        })
      ).rejects.toThrow('WebGPU is not supported');

      expect(result.current.status).toBe('error');
    });

    it('classifies load failures and recovers cleanly via retryLoad({ cleanCache: true, freshWorker: true })', async () => {
      vi.mocked(webllm.CreateWebWorkerMLCEngine).mockRejectedValueOnce(
        new Error('Cache.add() encountered a network error while fetching params_shard_0.bin')
      );

      const { result } = renderHook(() => useWebLLM());

      await act(async () => {
        await expect(result.current.initEngine()).rejects.toThrow('Cache.add()');
      });

      expect(result.current.status).toBe('error');
      expect(result.current.classifiedError?.suggestsCorruptCache).toBe(true);
      expect(result.current.progressText).toContain('Model load failed');

      await act(async () => {
        await result.current.retryLoad?.(DEFAULT_MODEL, {
          cleanCache: true,
          freshWorker: true,
        });
      });

      expect(webllm.deleteModelAllInfoInCache).toHaveBeenCalledWith(DEFAULT_MODEL, expect.anything());
      expect(result.current.status).toBe('ready');
      expect(result.current.classifiedError).toBeNull();
    });

    it('tracks cached models, deletes single model cache, and clears all cached models', async () => {
      const { result } = renderHook(() => useWebLLM());

      await act(async () => {
        await result.current.loadModel('Qwen2.5-Coder-0.5B-Instruct-q4f16_1-MLC');
      });
      await act(async () => {
        await result.current.loadModel('Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC');
      });

      await act(async () => {
        await result.current.refreshCatalogAndCache?.();
      });

      expect(result.current.cachedModels).toContain('Qwen2.5-Coder-0.5B-Instruct-q4f16_1-MLC');
      expect(result.current.cachedModels).toContain('Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC');

      await act(async () => {
        await result.current.deleteModelCache?.('Qwen2.5-Coder-0.5B-Instruct-q4f16_1-MLC');
      });
      expect(result.current.cachedModels).not.toContain('Qwen2.5-Coder-0.5B-Instruct-q4f16_1-MLC');
      expect(result.current.cachedModels).toContain('Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC');

      await act(async () => {
        const res = await result.current.clearAllModelCaches?.();
        expect(res?.deletedIds).toContain('Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC');
      });

      expect(result.current.cachedModels).toEqual([]);
      expect(result.current.status).toBe('unloaded');
    });

    it('throws error when generate is invoked while engine is unloaded', async () => {
      const { result } = renderHook(() => useWebLLM());

      await expect(
        act(async () => {
          await result.current.generate('Query');
        })
      ).rejects.toThrow('WebLLM engine is not loaded');
    });

    it('transitions to error state when generation fails during inference', async () => {
      mockEngineInstance = createMockEngine({ shouldFailGenerate: true });
      const { result } = renderHook(() => useWebLLM());

      await act(async () => {
        await result.current.initEngine();
      });

      let caughtGenError: any;
      await act(async () => {
        try {
          await result.current.generate('Trigger error');
        } catch (err) {
          caughtGenError = err;
        }
      });

      expect(caughtGenError).toBeDefined();
      expect(caughtGenError.message).toContain('WebGPU pipeline execution error');
      expect(result.current.status).toBe('error');
      expect(result.current.error).toContain('WebGPU pipeline execution error');
    });
  });

  // =========================================================================
  // 5. Interruption & Cancellation Lifecycle
  // =========================================================================
  describe('5. Interruption & Cancellation Lifecycle', () => {
    it('halts active token stream and calls interruptGenerate upon interrupt()', async () => {
      const { result } = renderHook(() => useWebLLM());

      await act(async () => {
        await result.current.initEngine();
      });

      let genPromise: Promise<string>;
      act(() => {
        genPromise = result.current.generate('Long running synthesis prompt');
      });

      expect(result.current.status).toBe('generating');

      await act(async () => {
        await result.current.interrupt();
        await genPromise!;
      });

      expect(mockEngineInstance.interruptGenerate).toHaveBeenCalled();
      expect(result.current.status).toBe('ready');

      const outcome = await genPromise!;
      expect(typeof outcome).toBe('string');
    });

    it('unloads/disposes engine resources and resets status to unloaded upon unload()', async () => {
      const { result } = renderHook(() => useWebLLM());

      await act(async () => {
        await result.current.initEngine();
      });
      expect(result.current.status).toBe('ready');

      await act(async () => {
        await result.current.unload();
      });

      expect(mockEngineInstance.unload).toHaveBeenCalled();
      expect(result.current.status).toBe('unloaded');
      expect(result.current.engine).toBeNull();
      expect(result.current.progress).toBe(0);
      expect(result.current.progressText).toContain('unloaded');
    });
  });

  // =========================================================================
  // 6. End-to-End DOM Wiring with ResearchFeed / ResearchComposer / useReActAgent
  // =========================================================================
  describe('6. End-to-End DOM Wiring with ResearchFeed / ResearchComposer / useReActAgent', () => {
    it('shows loading animation and hides raw streaming tokens inside ResearchFeed until synthesis completes', () => {
      render(
        <ResearchFeed
          messages={[]}
          chunks={[]}
          status={{
            state: 'Synthesizing',
            currentStepMessage: 'Synthesizing via WebLLM...',
            elapsedMs: 420,
            activeChunkCount: 1,
          }}
          streamingTokens="def calculate_relevance_score(ast_node):"
          onSelectChunk={vi.fn()}
          onSelectPrompt={vi.fn()}
          onOpenConnectRepo={vi.fn()}
          onOpenFiles={vi.fn()}
          onOpenAtlas={vi.fn()}
        />
      );

      const progress = screen.getByTestId('studio-progress-status');
      expect(progress).toHaveTextContent('Synthesizing');
      expect(progress).not.toHaveTextContent('calculate_relevance_score');
      expect(screen.queryByTestId('studio-streaming-preview')).not.toBeInTheDocument();
    });

    it('streams tokens into ResearchFeed via useReActAgent and WebLLM', async () => {
      mockEngineInstance = createMockEngine({
        tokens: ['{"answer": "Qwen2.5-Coder analyzed JWT validation."}'],
      });

      const { result: llmResult } = renderHook(() => useWebLLM());
      await act(async () => {
        await llmResult.current.initEngine();
      });

      const { result: agentResult } = renderHook(() =>
        useReActAgent({ webLLM: llmResult.current })
      );

      render(
        <>
          <ResearchFeed
            messages={agentResult.current.messages}
            chunks={agentResult.current.activeChunks}
            status={agentResult.current.agentStatus}
            streamingTokens={agentResult.current.streamingTokens}
            onSelectChunk={agentResult.current.setSelectedChunkId}
            onSelectPrompt={agentResult.current.submitQuery}
            onOpenConnectRepo={vi.fn()}
            onOpenFiles={vi.fn()}
            onOpenAtlas={vi.fn()}
          />
          <ResearchComposer
            status={agentResult.current.agentStatus}
            onSubmit={agentResult.current.submitQuery}
            onCancel={agentResult.current.cancelQuery}
          />
        </>
      );

      expect(screen.getByTestId('studio-empty-briefing')).toBeInTheDocument();

      await act(async () => {
        await agentResult.current.submitQuery('Find JWT validation method');
      });

      expect(agentResult.current.agentStatus.state).toBe('Complete');
      expect(agentResult.current.messages.length).toBeGreaterThan(1);

      const latestMsg =
        agentResult.current.messages[agentResult.current.messages.length - 1];
      expect(latestMsg.role).toBe('assistant');
      expect(latestMsg.content).toContain('Qwen2.5-Coder');
      expect(latestMsg.reActState).toBe('Complete');
    });

    it('triggers workflow execution in full App DOM when user submits query', async () => {
      const user = userEvent.setup();
      render(<App />);

      const input = screen.getByTestId('chat-input-textarea');
      const sendBtn = screen.getByTestId('chat-send-btn');

      await user.type(input, 'Retrieve AST connection pool');
      await user.click(sendBtn);

      expect(screen.getByTestId('message-list')).toBeInTheDocument();
    });

    it('stops WebLLM stream and resets agent state when cancel button is clicked', async () => {
      const { result: llmResult } = renderHook(() => useWebLLM());
      await act(async () => {
        await llmResult.current.initEngine();
      });

      const { result: agentResult } = renderHook(() =>
        useReActAgent({ webLLM: llmResult.current })
      );

      await act(async () => {
        const p = agentResult.current.submitQuery('Query AST');
        agentResult.current.cancelQuery();
        await p.catch(() => {});
      });

      expect(agentResult.current.agentStatus.state).toBe('Idle');
      expect(agentResult.current.agentStatus.currentStepMessage).toContain('cancelled');
      expect(agentResult.current.streamingTokens).toBe('');
    });
  });

  // =========================================================================
  // 7. Concurrency Guards & Device Loss Resilience
  // =========================================================================
  describe('7. Concurrency Guards & Device Loss Resilience', () => {
    it('rejects generate() when called concurrently while initEngine() is in-flight', async () => {
      const { result } = renderHook(() => useWebLLM());

      let caughtGenerateError: any;
      await act(async () => {
        const initP = result.current.initEngine();
        const genP = result.current.generate('Prompt while loading').catch((e) => {
          caughtGenerateError = e;
        });
        await Promise.all([initP, genP]);
      });

      expect(caughtGenerateError).toBeDefined();
      expect(caughtGenerateError.message).toMatch(/WebLLM engine is not loaded/);
      expect(result.current.status).toBe('ready');
    });

    it('survives rapid bursts of interrupt() while generate() is actively in progress', async () => {
      const { result } = renderHook(() => useWebLLM());
      await act(async () => {
        await result.current.initEngine();
      });

      await act(async () => {
        const genP = result.current.generate('Prompt under interrupt');
        for (let i = 0; i < 5; i++) {
          result.current.interrupt();
        }
        await genP;
      });

      expect(result.current.status).toBe('ready');
      expect(result.current.error).toBeNull();
    });

    it('records error state and error message when generation throws during inference', async () => {
      mockEngineInstance = createMockEngine({ shouldFailGenerate: true });
      const { result } = renderHook(() => useWebLLM());

      await act(async () => {
        await result.current.initEngine();
      });

      await act(async () => {
        await expect(result.current.generate('Failing prompt')).rejects.toThrow(
          'WebGPU pipeline execution error during inference'
        );
      });

      expect(result.current.status).toBe('error');
      expect(result.current.error).toContain('WebGPU pipeline execution error');
    });
  });
});
