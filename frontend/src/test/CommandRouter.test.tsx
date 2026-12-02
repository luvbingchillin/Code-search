import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, renderHook, act } from '@testing-library/react';
import React from 'react';
import { parseCommandInput, formatCommandSubmission } from '../utils/commandRouter';
import { ResearchComposer } from '../components/studio/ResearchComposer';
import { ResearchFeed } from '../components/studio/ResearchFeed';
import { useReActAgent } from '../hooks/useReActAgent';
import { RepositoryItem } from '../types';

describe('Deterministic Slash-Command Routing & Mode Pill Suite', () => {
  const sampleRepo: RepositoryItem = {
    id: 'requests',
    name: 'psf/requests',
    path: 'C:/repos/requests',
    chunksCount: 284,
  };

  describe('1. Pure Command Parser (parseCommandInput & formatCommandSubmission)', () => {
    it('parses explicit /search, /chat, aliases, and system commands deterministically', () => {
      expect(parseCommandInput('/search Session.send')).toEqual({
        kind: 'search',
        query: 'Session.send',
        explicitPrefix: true,
      });
      expect(parseCommandInput('/ask HTTPAdapter')).toEqual({
        kind: 'search',
        query: 'HTTPAdapter',
        explicitPrefix: true,
      });
      expect(parseCommandInput('/reposearch Response')).toEqual({
        kind: 'search',
        query: 'Response',
        explicitPrefix: true,
      });
      expect(parseCommandInput('/chat explain decorators')).toEqual({
        kind: 'chat',
        prompt: 'explain decorators',
        explicitPrefix: true,
      });
      expect(parseCommandInput('/ask-anything who are you?')).toEqual({
        kind: 'chat',
        prompt: 'who are you?',
        explicitPrefix: true,
      });
      expect(parseCommandInput('/overview')).toEqual({
        kind: 'overview',
        explicitPrefix: true,
      });
      expect(parseCommandInput('/search what is this')).toEqual({
        kind: 'overview',
        explicitPrefix: true,
      });
      expect(parseCommandInput('/search what does this codebase do?')).toEqual({
        kind: 'overview',
        explicitPrefix: true,
      });
      expect(parseCommandInput('/status')).toEqual({ kind: 'status' });
      expect(parseCommandInput('/repo')).toEqual({ kind: 'status' });
      expect(parseCommandInput('/help')).toEqual({ kind: 'help' });
    });

    it('rejects unknown /commands and empty /search or /chat arguments without falling through', () => {
      expect(parseCommandInput('/foobar test')).toEqual({
        kind: 'unknown_command',
        command: '/foobar',
      });
      expect(parseCommandInput('/search')).toEqual({
        kind: 'empty_argument',
        command: '/search',
      });
      expect(parseCommandInput('/chat   ')).toEqual({
        kind: 'empty_argument',
        command: '/chat',
      });
    });

    it('binds plain text strictly to the active mode pill via formatCommandSubmission', () => {
      expect(formatCommandSubmission('Session.send', 'search')).toBe('/search Session.send');
      expect(formatCommandSubmission('who are you', 'chat')).toBe('/chat who are you');
      expect(formatCommandSubmission('/overview', 'chat')).toBe('/overview');
    });
  });

  describe('2. ResearchComposer Mode Pill (/search default | /chat direct SLM)', () => {
    it('defaults to /search pill and switches cleanly to /chat with explicit prefix enforcement', () => {
      const handleSubmit = vi.fn();
      render(
        <ResearchComposer
          status={{ state: 'Idle', currentStepMessage: 'Ready', activeChunkCount: 0, elapsedMs: 0 }}
          onSubmit={handleSubmit}
          onCancel={vi.fn()}
          hasActiveRepo={true}
          activeRepoName="psf/requests"
        />
      );

      const searchPill = screen.getByTestId('mode-pill-search');
      const chatPill = screen.getByTestId('mode-pill-chat');
      const textarea = screen.getByTestId('chat-input-textarea');
      const sendBtn = screen.getByTestId('chat-send-btn');

      expect(searchPill).toHaveAttribute('aria-pressed', 'true');
      expect(chatPill).toHaveAttribute('aria-pressed', 'false');

      fireEvent.change(textarea, { target: { value: 'Session.send' } });
      fireEvent.click(sendBtn);
      expect(handleSubmit).toHaveBeenLastCalledWith('/search Session.send');

      // Switch to General (/chat) pill
      fireEvent.click(chatPill);
      expect(chatPill).toHaveAttribute('aria-pressed', 'true');
      expect(searchPill).toHaveTextContent('Codebase');
      expect(chatPill).toHaveTextContent('General');
      expect(textarea).toHaveAttribute(
        'placeholder',
        'Ask General Chat (local AI model, no repo lookup)...'
      );
      expect(sendBtn).toHaveTextContent('Ask AI');

      fireEvent.change(textarea, { target: { value: 'Explain Python generators' } });
      fireEvent.click(sendBtn);
      expect(handleSubmit).toHaveBeenLastCalledWith('/chat Explain Python generators');
    });
  });

  describe('3. Agent Dispatch: /chat Multi-Turn Memory, Unknown Commands & No-Match Badge Accuracy', () => {
    it('runs /chat directly on loaded WebGPU SLM with multi-turn memory and zero AST search or citations', async () => {
      const mockSearch = vi.fn();
      const mockGenerate = vi
        .fn()
        .mockResolvedValueOnce('Generators yield values lazily via `yield`.')
        .mockResolvedValueOnce('Yes, `yield from` delegates to a sub-generator.');
      const mockWebLLM = {
        status: 'ready' as const,
        progress: 100,
        progressText: 'Ready',
        currentModel: 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC',
        error: null,
        isWebGPUSupported: true,
        engine: {},
        loadModel: vi.fn(),
        initEngine: vi.fn(),
        generate: mockGenerate,
        generateStream: vi.fn(),
        interrupt: vi.fn(),
        unload: vi.fn(),
      };

      const { result } = renderHook(() =>
        useReActAgent({
          activeRepo: null,
          initialChunks: [],
          webLLM: mockWebLLM,
          nemoIR: { searchAstChunks: mockSearch } as any,
        })
      );

      await act(async () => {
        await result.current.submitQuery('/chat explain Python generators');
      });

      expect(mockSearch).not.toHaveBeenCalled();
      expect(mockGenerate).toHaveBeenCalledTimes(1);
      const firstMsg = result.current.messages[result.current.messages.length - 1];
      expect(firstMsg.synthesisMode).toBe('chat');
      expect(firstMsg.modelLabel).toBe('Qwen 1.5B');
      expect(firstMsg.citedChunks).toEqual([]);
      expect(firstMsg.content).toContain('Generators yield values lazily');

      // Second General Chat turn includes prior turn history
      await act(async () => {
        await result.current.submitQuery('/chat what about yield from?');
      });

      expect(mockSearch).not.toHaveBeenCalled();
      expect(mockGenerate).toHaveBeenCalledTimes(2);
      const secondCallMessages = mockGenerate.mock.calls[1][0] as Array<{
        role: string;
        content: string;
      }>;
      expect(secondCallMessages).toEqual(
        expect.arrayContaining([
          { role: 'user', content: 'explain Python generators' },
          { role: 'assistant', content: 'Generators yield values lazily via `yield`.' },
          { role: 'user', content: 'what about yield from?' },
        ])
      );
    });

    it('rejects unknown /commands without hitting AST search', async () => {
      const mockSearch = vi.fn();
      const { result } = renderHook(() =>
        useReActAgent({
          activeRepo: sampleRepo,
          nemoIR: { searchAstChunks: mockSearch } as any,
        })
      );

      await act(async () => {
        await result.current.submitQuery('/unknowncmd foo');
      });

      expect(mockSearch).not.toHaveBeenCalled();
      const lastMsg = result.current.messages[result.current.messages.length - 1];
      expect(lastMsg.content).toContain('Unknown Command: `/unknowncmd`');
      expect(lastMsg.citedChunks).toEqual([]);
    });

    it('tags 0-match EmptyFallback replies as no-match (never slm) even when WebLLM is loaded', async () => {
      const mockSearch = vi.fn().mockResolvedValue([]);
      const mockWebLLM = {
        status: 'ready' as const,
        progress: 100,
        progressText: 'Ready',
        currentModel: 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC',
        error: null,
        isWebGPUSupported: true,
        engine: {},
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
          webLLM: mockWebLLM,
          nemoIR: { searchAstChunks: mockSearch } as any,
        })
      );

      await act(async () => {
        await result.current.submitQuery('/search what the sgma');
      });

      const lastMsg = result.current.messages[result.current.messages.length - 1];
      expect(lastMsg.synthesisMode).toBe('no-match');
      expect(lastMsg.modelLabel).toBeUndefined();
      expect(lastMsg.citedChunks).toEqual([]);

      const { rerender } = render(
        <ResearchFeed
          messages={[lastMsg]}
          chunks={[]}
          status={{ state: 'Complete', currentStepMessage: 'Done', activeChunkCount: 0, elapsedMs: 10 }}
          onSelectChunk={vi.fn()}
          onSelectPrompt={vi.fn()}
          onOpenConnectRepo={vi.fn()}
          onOpenFiles={vi.fn()}
          onOpenAtlas={vi.fn()}
          webLLMStatus="unloaded"
          selectedModelLabel="Qwen 1.5B"
          onLoadWebLLM={vi.fn()}
        />
      );
      expect(screen.getByTestId('message-mode-badge')).toHaveTextContent('Codebase AST · No Match');
      expect(screen.getByTestId('ast-search-upgrade-bar')).toHaveTextContent('Local AI model not loaded');

      rerender(
        <ResearchFeed
          messages={[lastMsg]}
          chunks={[]}
          status={{ state: 'Complete', currentStepMessage: 'Done', activeChunkCount: 0, elapsedMs: 10 }}
          onSelectChunk={vi.fn()}
          onSelectPrompt={vi.fn()}
          onOpenConnectRepo={vi.fn()}
          onOpenFiles={vi.fn()}
          onOpenAtlas={vi.fn()}
          webLLMStatus="ready"
          selectedModelLabel="Qwen 1.5B"
          onLoadWebLLM={vi.fn()}
        />
      );
      expect(screen.getByTestId('no-match-slm-skipped-note')).toHaveTextContent(
        '0 matching code definitions found, so Qwen 1.5B was not called'
      );
    });
  });
});
