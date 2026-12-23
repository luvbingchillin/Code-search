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
    it('parses explicit /search, aliases, and system commands deterministically', () => {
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

    it('rejects unknown /commands (including removed /chat) and empty /search arguments without falling through', () => {
      expect(parseCommandInput('/foobar test')).toEqual({
        kind: 'unknown_command',
        command: '/foobar',
      });
      expect(parseCommandInput('/chat explain decorators')).toEqual({
        kind: 'unknown_command',
        command: '/chat',
      });
      expect(parseCommandInput('/search')).toEqual({
        kind: 'empty_argument',
        command: '/search',
      });
    });

    it('formats plain text as explicit /search commands via formatCommandSubmission', () => {
      expect(formatCommandSubmission('Session.send', 'search')).toBe('/search Session.send');
      expect(formatCommandSubmission('/overview', 'search')).toBe('/overview');
    });
  });

  describe('2. ResearchComposer Focused Codebase Search Submission', () => {
    it('submits plain queries as /search with no General /chat toggle clutter', () => {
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

      expect(screen.queryByTestId('mode-pill-chat')).not.toBeInTheDocument();
      const textarea = screen.getByTestId('chat-input-textarea');
      const sendBtn = screen.getByTestId('chat-send-btn');

      fireEvent.change(textarea, { target: { value: 'Session.send' } });
      fireEvent.click(sendBtn);
      expect(handleSubmit).toHaveBeenLastCalledWith('/search Session.send');
    });
  });

  describe('3. Agent Dispatch: Unknown Commands & No-Match Badge Accuracy', () => {
    it('rejects removed /chat cleanly as an unknown command without hitting AST search', async () => {
      const mockSearch = vi.fn();
      const { result } = renderHook(() =>
        useReActAgent({
          activeRepo: sampleRepo,
          nemoIR: { searchAstChunks: mockSearch } as any,
        })
      );

      await act(async () => {
        await result.current.submitQuery('/chat explain Python generators');
      });

      expect(mockSearch).not.toHaveBeenCalled();
      const lastMsg = result.current.messages[result.current.messages.length - 1];
      expect(lastMsg.content).toContain('Unknown Command: `/chat`');
      expect(lastMsg.citedChunks).toEqual([]);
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
      expect(screen.getByTestId('message-mode-badge')).toHaveTextContent('No Matches');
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
