import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  buildConversationScopeKey,
  sanitizeMessagesForPersistence,
} from '../services/conversationStore';
import {
  loadWorkspacePrefs,
  parseWorkspacePrefs,
  purgeRepoPrefs,
  recordRecentQuery,
  saveWorkspacePrefs,
  WORKSPACE_PREFS_STORAGE_KEY,
} from '../utils/workspacePrefs';
import { useResearchNotes } from '../hooks/useResearchNotes';
import { useReActAgent } from '../hooks/useReActAgent';
import { ResearchComposer } from '../components/studio/ResearchComposer';
import { apiClient } from '../services/apiClient';
import type { ChatMessage, RepositoryItem } from '../types';

const REPO_A: RepositoryItem = {
  id: 'repo-a',
  name: 'psf/requests',
  path: 'data/cloned_repos/repo-a',
  chunksCount: 10,
};

const REPO_B: RepositoryItem = {
  id: 'repo-b',
  name: 'encode/httpx',
  path: 'data/cloned_repos/repo-b',
  chunksCount: 8,
};

describe('Workspace Persistence Suite', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('1. Conversation Sanitization', () => {
    it('drops welcome/switch dividers, strips binary traceBytes, truncates oversized code, and caps at 40 messages', () => {
      const hugeCode = 'x'.repeat(3000);
      const msgs: ChatMessage[] = [
        { id: 'welcome-msg', role: 'assistant', content: 'Welcome', timestamp: '10:00' },
        { id: 'repo-switch-1', role: 'system', content: 'Switched', timestamp: '10:00' },
        ...Array.from({ length: 45 }, (_, i) => ({
          id: `msg-${i}`,
          role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
          content: `Turn ${i}`,
          timestamp: '10:01',
          traceSnapshot: {
            timeline: [],
            traceBytes: new Uint8Array([1, 2, 3]),
            provenance: null,
          },
          searchHits:
            i === 44
              ? [
                  {
                    id: 'a.py:fn:1',
                    filePath: 'a.py',
                    fileName: 'a.py',
                    astNodeType: 'FunctionDef' as const,
                    identifier: 'fn',
                    startLine: 1,
                    endLine: 50,
                    code: hugeCode,
                    relevanceScore: 0.9,
                  },
                ]
              : undefined,
        })),
      ];

      const clean = sanitizeMessagesForPersistence(msgs);
      expect(clean).toHaveLength(40);
      expect(clean[0].id).toBe('msg-5');
      expect(clean[clean.length - 1].traceSnapshot).toBeUndefined();
      expect(clean[clean.length - 1].searchHits?.[0].code.length).toBeLessThan(1300);
      expect(buildConversationScopeKey('psf/requests', null)).toBe('repo:psf/requests');
      expect(buildConversationScopeKey('psf/requests', 'grp-1')).toBe('group:grp-1');
    });
  });

  describe('2. Workspace UI Prefs, Recent Queries & Orphan Note Cleanup', () => {
    it('saves, loads, deduplicates recent queries, tolerates corrupt JSON, and purges repo prefs', () => {
      expect(parseWorkspacePrefs('{corrupt json')).toMatchObject({
        searchMode: 'hybrid',
        codeMapView: 'flow2d',
        expandedFilesPinned: true,
      });

      saveWorkspacePrefs({ searchMode: 'exact', codeMapView: 'strata3d' }, { ignoreTestEnv: true });
      recordRecentQuery('repo:repo-a', 'Session.send', { ignoreTestEnv: true });
      recordRecentQuery('repo:repo-a', 'HTTPAdapter', { ignoreTestEnv: true });
      recordRecentQuery('repo:repo-a', 'Session.send', { ignoreTestEnv: true });
      recordRecentQuery('repo:repo-b', 'AsyncClient', { ignoreTestEnv: true });

      const loaded = loadWorkspacePrefs({ ignoreTestEnv: true });
      expect(loaded.searchMode).toBe('exact');
      expect(loaded.codeMapView).toBe('strata3d');
      expect(loaded.recentQueriesByRepo['repo:repo-a']).toEqual(['Session.send', 'HTTPAdapter']);

      purgeRepoPrefs('repo-a', { ignoreTestEnv: true });
      const afterPurge = loadWorkspacePrefs({ ignoreTestEnv: true });
      expect(afterPurge.recentQueriesByRepo['repo:repo-a']).toBeUndefined();
      expect(afterPurge.recentQueriesByRepo['repo:repo-b']).toEqual(['AsyncClient']);
      expect(window.localStorage.getItem(WORKSPACE_PREFS_STORAGE_KEY)).toBeTruthy();
    });

    it('purges notes only for the deleted repository via purgeRepoNotes', () => {
      const { result, rerender } = renderHook(
        ({ repoId }: { repoId: string }) => useResearchNotes(repoId),
        { initialProps: { repoId: 'repo-a' } }
      );

      act(() => {
        result.current.togglePinNote({ sourceId: 'a:fn:1', kind: 'symbol', title: 'fnA' });
      });
      rerender({ repoId: 'repo-b' });
      act(() => {
        result.current.togglePinNote({ sourceId: 'b:fn:1', kind: 'symbol', title: 'fnB' });
      });

      act(() => {
        result.current.purgeRepoNotes('repo-a');
      });
      expect(result.current.notes).toHaveLength(1);
      rerender({ repoId: 'repo-a' });
      expect(result.current.notes).toHaveLength(0);
    });

    it('recalls recent queries in ResearchComposer using ArrowUp and ArrowDown', async () => {
      const user = userEvent.setup();
      render(
        <ResearchComposer
          status={{ state: 'Idle', currentStepMessage: 'Ready', elapsedMs: 0, activeChunkCount: 1 }}
          onSubmit={vi.fn()}
          onCancel={vi.fn()}
          hasActiveRepo={true}
          recentQueries={['Session.send', 'HTTPAdapter.build_response']}
        />
      );

      const input = screen.getByTestId('chat-input-textarea');
      await user.click(input);
      await user.keyboard('{ArrowUp}');
      expect(input).toHaveValue('Session.send');

      await user.keyboard('{ArrowUp}');
      expect(input).toHaveValue('HTTPAdapter.build_response');

      await user.keyboard('{ArrowDown}');
      expect(input).toHaveValue('Session.send');

      await user.keyboard('{ArrowDown}');
      expect(input).toHaveValue('');
    });
  });

  describe('3. Per-Repo Backend SQLite Conversation Sync in useReActAgent', () => {
    it('hydrates per-repo threads on switch and deletes saved thread on New Session', async () => {
      const savedByScope: Record<string, ChatMessage[]> = {
        'repo:repo-a': [
          { id: 'u-a1', role: 'user', content: 'Explain Session in repo A', timestamp: '10:00' },
          { id: 'a-a1', role: 'assistant', content: 'Session handles HTTP pooling.', timestamp: '10:01' },
        ],
        'repo:repo-b': [
          { id: 'u-b1', role: 'user', content: 'Explain AsyncClient in repo B', timestamp: '11:00' },
        ],
      };

      const getSpy = vi
        .spyOn(apiClient, 'getWorkspaceConversation')
        .mockImplementation(async (scopeKey) => ({
          scope_key: scopeKey,
          messages: savedByScope[scopeKey] ?? [],
          updated_at: '2026-12-23T00:00:00Z',
        }));
      const saveSpy = vi
        .spyOn(apiClient, 'saveWorkspaceConversation')
        .mockImplementation(async (scopeKey, messages) => {
          savedByScope[scopeKey] = messages;
          return { scope_key: scopeKey, message_count: messages.length, updated_at: '2026-12-23T00:01:00Z' };
        });
      const deleteSpy = vi
        .spyOn(apiClient, 'deleteWorkspaceConversation')
        .mockImplementation(async (scopeKey) => {
          delete savedByScope[scopeKey];
          return { scope_key: scopeKey, deleted: true };
        });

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
      expect(getSpy).toHaveBeenCalledWith('repo:repo-a', expect.any(Object));

      // Switch to Repo B -> cleanly swaps thread to Repo B's persisted messages
      rerender({ repo: REPO_B });
      await waitFor(() => {
        expect(result.current.messages.some((m) => m.id === 'u-b1')).toBe(true);
      });
      expect(result.current.messages.some((m) => m.id === 'u-a1')).toBe(false);

      // New Session deletes Repo B's persisted thread
      act(() => {
        result.current.clearMessages?.();
      });
      expect(deleteSpy).toHaveBeenCalledWith('repo:repo-b');
      expect(result.current.messages).toHaveLength(0);
      expect(saveSpy).toBeDefined();
    });
  });
});
