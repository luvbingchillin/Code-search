import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  createExternalLlmModelAdapter,
  streamExternalLlmCompletion,
  type ExternalLlmConfig,
} from '../services/externalLlmAdapter';
import {
  EXTERNAL_LLM_SESSION_KEY,
  EXTERNAL_LLM_STORAGE_KEY,
  useExternalLLM,
} from '../hooks/useExternalLLM';
import {
  loadAllNotesFromStorage,
  RESEARCH_NOTES_STORAGE_KEY,
  useResearchNotes,
} from '../hooks/useResearchNotes';
import { generateAgentContextMarkdown } from '../utils/notesExport';
import { isRealWebLLMEngine } from '../hooks/agent/citationGrounding';
import { stripReasoningThinkTags } from '../utils/slmCatalog';
import { useFocusTrap } from '../hooks/useFocusTrap';

const TEST_EXTERNAL_CONFIG: ExternalLlmConfig = {
  activeProvider: 'external',
  preset: 'ollama',
  baseUrl: 'http://localhost:11434/v1',
  model: 'qwen2.5-coder:7b',
  apiKey: '',
};

function createReadableSseStream(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const part of chunks) {
        controller.enqueue(encoder.encode(part));
      }
      controller.close();
    },
  });
}

describe('Audit Remediation Regression Suite', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('1. External LLM SSE Parser, Framing & Lifecycle', () => {
    it('handles split SSE frames, skips malformed JSON, and flushes EOF tail without trailing newlines', async () => {
      const sseChunks = [
        'data: {"choices":[{"delta":{"content":"Hel',
        'lo "}}]}\n\ndata: {not-valid-json}\n\ndata: {"choices":[{"delta":{"content":"World"}}]}',
      ];
      const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(createReadableSseStream(sseChunks), {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        })
      );

      const seen: string[] = [];
      const result = await streamExternalLlmCompletion({
        config: TEST_EXTERNAL_CONFIG,
        messages: [{ role: 'user', content: 'hi' }],
        onToken: (_delta: string, acc: string) => seen.push(acc),
      });

      expect(result).toBe('Hello World');
      expect(seen).toEqual(['Hello ', 'Hello World']);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('surfaces SSE error payloads as thrown Errors', async () => {
      const sseChunks = ['data: {"error":"Upstream rate limited"}\n\n'];
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(createReadableSseStream(sseChunks), {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        })
      );

      await expect(
        streamExternalLlmCompletion({
          config: TEST_EXTERNAL_CONFIG,
          messages: [{ role: 'user', content: 'hi' }],
        })
      ).rejects.toThrow(/Upstream rate limited/);
    });

    it('unwraps markdown-fenced JSON in externalLlmAdapter and invokes lifecycle hooks', async () => {
      const fenced = '```json\n{"answer": "Verified summary"}\n```';

      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(
          createReadableSseStream([
            `data: ${JSON.stringify({ choices: [{ delta: { content: fenced } }] })}\n\n`,
          ]),
          {
            status: 200,
            headers: { 'Content-Type': 'text/event-stream' },
          }
        )
      );

      const onStart = vi.fn();
      const onEnd = vi.fn();
      const adapter = createExternalLlmModelAdapter(TEST_EXTERNAL_CONFIG, { onStart, onEnd });
      const out = await adapter.complete({
        stageId: 'Synthesizing',
        messages: [{ role: 'user', content: 'explain' }],
        tools: [],
        outputSchema: {},
        options: { maxTokens: 256, temperature: 0.1 },
      });

      expect(JSON.parse(out.content ?? '')).toEqual({ answer: 'Verified summary' });
      expect(onStart).toHaveBeenCalledTimes(1);
      expect(onEnd).toHaveBeenCalledTimes(1);
    });
  });

  describe('2. useExternalLLM Storage Isolation & Stale Probe Cancellation', () => {
    it('never writes API keys into localStorage when updating config', () => {
      const { result } = renderHook(() => useExternalLLM());

      act(() => {
        result.current.selectPreset('openai');
        result.current.updateConfig({ apiKey: 'sk-test-secret-123' });
      });

      const localRaw = window.localStorage.getItem(EXTERNAL_LLM_STORAGE_KEY) || '';
      expect(localRaw).not.toContain('sk-test-secret-123');
      expect(result.current.config.apiKey).toBe('sk-test-secret-123');
      expect(EXTERNAL_LLM_SESSION_KEY).toBe('codeseek_external_llm_api_key');
    });

    it('aborts stale probeModels when user switches presets mid-flight', async () => {
      let capturedSignal: AbortSignal | undefined;
      vi.spyOn(globalThis, 'fetch').mockImplementationOnce((_url, init) => {
        capturedSignal = init?.signal ?? undefined;
        return new Promise((_resolve, reject) => {
          capturedSignal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      });

      const { result } = renderHook(() => useExternalLLM());

      let probePromise!: Promise<string[]>;
      act(() => {
        probePromise = result.current.probeModels();
      });

      act(() => {
        result.current.selectPreset('lmstudio');
      });

      const models = await probePromise;
      expect(capturedSignal?.aborted).toBe(true);
      expect(models).toEqual([]);
      expect(result.current.config.preset).toBe('lmstudio');
    });
  });

  describe('3. Research Notes Return Values, Validation & Markdown Escaping', () => {
    it('returns accurate boolean synchronously from togglePinNote', () => {
      const { result } = renderHook(() => useResearchNotes('repo-1'));

      let firstAdded = false;
      act(() => {
        firstAdded = result.current.togglePinNote({
          sourceId: 'src/a.ts:fn:1',
          kind: 'symbol',
          title: 'fn',
        });
      });
      expect(firstAdded).toBe(true);
      expect(result.current.notes).toHaveLength(1);

      let secondAdded = true;
      act(() => {
        secondAdded = result.current.togglePinNote({
          sourceId: 'src/a.ts:fn:1',
          kind: 'symbol',
          title: 'fn',
        });
      });
      expect(secondAdded).toBe(false);
      expect(result.current.notes).toHaveLength(0);
    });

    it('filters corrupt entries when reading research notes from localStorage', () => {
      window.localStorage.setItem(
        RESEARCH_NOTES_STORAGE_KEY,
        JSON.stringify([
          { id: 'ok-1', sourceId: 's1', repoId: 'r1', kind: 'symbol', title: 'Valid' },
          { id: '', sourceId: 's2', repoId: 'r1', kind: 'symbol', title: 'Missing id' },
          { id: 'bad-kind', sourceId: 's3', repoId: 'r1', kind: 'unknown', title: 'Bad kind' },
          null,
          42,
        ])
      );

      const loaded = loadAllNotesFromStorage();
      expect(loaded).toHaveLength(1);
      expect(loaded[0].id).toBe('ok-1');
    });

    it('escapes YAML frontmatter scalars and uses dynamic backtick fences for nested triple backticks', () => {
      const md = generateAgentContextMarkdown({
        repo: {
          id: 'demo',
          name: 'repo "with"\nquotes',
          path: '/tmp/demo',
          chunksCount: 1,
        },
        notes: [
          {
            id: 'n1',
            sourceId: 'a.ts:doc:1',
            repoId: 'demo',
            kind: 'symbol',
            title: 'doc',
            filePath: 'a.ts',
            startLine: 1,
            endLine: 4,
            language: 'typescript',
            code: 'const sample = ```nested```;\nreturn sample;',
            createdAt: '2026-01-01T00:00:00Z',
          },
        ],
      });

      expect(md).toContain('repository: "repo \\"with\\"\\nquotes"');
      expect(md).toContain('````typescript');
      expect(md).toContain('\n````');
    });
  });

  describe('4. Citation Grounding & Think Tag Sanitization', () => {
    it('recognizes external providers and ModelAdapter engines as real LLM engines', () => {
      expect(
        isRealWebLLMEngine({
          status: 'ready',
          providerKind: 'external',
          generate: vi.fn(),
        } as any)
      ).toBe(true);

      expect(
        isRealWebLLMEngine({
          status: 'ready',
          createModelAdapter: vi.fn(),
          generate: vi.fn(),
        } as any)
      ).toBe(true);

      expect(
        isRealWebLLMEngine({
          status: 'ready',
          engine: { complete: vi.fn(), stream: vi.fn() },
          generate: vi.fn(),
        } as any)
      ).toBe(true);
    });

    it('strips uppercase <THINK> tags and orphaned closing </think> prefixes', () => {
      expect(stripReasoningThinkTags('<THINK>internal</THINK>Final answer')).toBe('Final answer');
      expect(stripReasoningThinkTags('stray thoughts</think>Clean reply')).toBe('Clean reply');
      expect(stripReasoningThinkTags('<think>still streaming...')).toBe('');
    });
  });

  describe('5. Focus Trap Stability Under Inline onClose Callbacks', () => {
    it('does not yank focus back to first element when parent re-renders with a new onClose closure', async () => {
      const user = userEvent.setup();
      const Harness: React.FC = () => {
        const [val, setVal] = React.useState('');
        const ref = useFocusTrap<HTMLDivElement>(true, () => {
          void val;
        });
        return (
          <div ref={ref} role="dialog" aria-modal="true">
            <button type="button">First</button>
            <input
              data-testid="second-input"
              value={val}
              onChange={(e) => setVal(e.target.value)}
            />
          </div>
        );
      };

      render(<Harness />);
      const input = screen.getByTestId('second-input');
      await user.click(input);
      await user.type(input, 'hello');
      expect(input).toHaveFocus();
      expect(input).toHaveValue('hello');
    });
  });
});
