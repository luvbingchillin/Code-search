import React from 'react';
import { useWebLLM } from './hooks/useWebLLM';
import { useNemoIR } from './hooks/useNemoIR';
import { useReActAgent } from './hooks/useReActAgent';
import { useTheme } from './hooks/useTheme';
import { StudioTopbar } from './components/studio/StudioTopbar';
import { StudioShell } from './components/studio/StudioShell';
import { ResearchFeed } from './components/studio/ResearchFeed';
import { ResearchComposer, ResearchComposerSubmitOptions } from './components/studio/ResearchComposer';
import { EvidenceInspector, invalidateStrataGraphCache } from './components/studio/EvidenceInspector';
import { RepoFileTree } from './components/viewer/RepoFileTree';
import { ConnectRepoModal } from './components/repo/ConnectRepoModal';
import { ModelManagerModal } from './components/model/ModelManagerModal';

const LazyTraceAuditModal = React.lazy(() =>
  import('./components/studio/TraceAuditModal').then((mod) => ({ default: mod.TraceAuditModal }))
);
import {
  FileSymbolNode,
  InspectorMode,
  RepoGroup,
  RepositoryItem,
  SearchMatcherMode,
} from './types';
import { apiClient } from './services/apiClient';
import { getSlmShortLabel } from './utils/slmCatalog';
import {
  createRepoGroupRecord,
  LAST_GROUP_STORAGE_KEY,
  loadRepoGroups,
  saveRepoGroups,
} from './utils/repoGroups';

export const LAST_REPO_STORAGE_KEY = 'codeseek_last_repo_id';

const isTestEnv =
  (typeof process !== 'undefined' &&
    (process.env?.NODE_ENV === 'test' || Boolean(process.env?.VITEST))) ||
  (typeof window !== 'undefined' && Boolean((window as any).__VITEST_ENVIRONMENT__));

export interface AppProps {
  autoConnectLastRepo?: boolean;
  autoInitWebLLM?: boolean;
}

export const App: React.FC<AppProps> = ({
  autoConnectLastRepo = !isTestEnv,
  autoInitWebLLM = false,
}) => {
  const [activeRepo, setActiveRepo] = React.useState<RepositoryItem | null>(null);
  const [repoGroups, setRepoGroups] = React.useState<RepoGroup[]>(() => loadRepoGroups());
  const [activeGroup, setActiveGroup] = React.useState<RepoGroup | null>(null);
  const [healthRefreshTrigger, setHealthRefreshTrigger] = React.useState<number>(0);
  const [isBackendOffline, setIsBackendOffline] = React.useState<boolean>(false);
  const [copiedBackendCmd, setCopiedBackendCmd] = React.useState<boolean>(false);
  const [strataFocusRequest, setStrataFocusRequest] = React.useState<{ chunkId: string; nonce: number } | null>(null);
  const [targetLineRequest, setTargetLineRequest] = React.useState<{
    chunkId: string;
    line: number;
    nonce: number;
  } | null>(null);
  const { theme, toggleTheme } = useTheme();
  const webLLM = useWebLLM({ autoInit: autoInitWebLLM });

  React.useEffect(() => {
    const scopeId =
      activeGroup && activeGroup.repoIds.length > 0
        ? activeGroup.repoIds.join(',')
        : activeRepo?.id ?? null;
    apiClient.setActiveRepoId(scopeId);
  }, [activeRepo?.id, activeGroup]);

  const handleBackendHealthChange = React.useCallback((healthy: boolean) => {
    setIsBackendOffline(!healthy);
  }, []);
  const nemoIR = useNemoIR();

  React.useEffect(() => {
    if (!isTestEnv) {
      void nemoIR.initNemo();
    }
  }, [nemoIR.initNemo]);
  const connectRepoByIdRef = React.useRef<
    ((repoId: string, options?: { silent?: boolean }) => Promise<void>) | undefined
  >(undefined);
  const agent = useReActAgent({
    webLLM,
    nemoIR,
    activeRepoPath: activeGroup ? undefined : activeRepo?.path,
    activeRepo,
    activeGroup,
    onConnectRepo: (repoId: string) => connectRepoByIdRef.current?.(repoId),
  });

  const agentRef = React.useRef(agent);
  agentRef.current = agent;
  const webLLMRef = React.useRef(webLLM);
  webLLMRef.current = webLLM;
  const nemoIRRef = React.useRef(nemoIR);
  nemoIRRef.current = nemoIR;

  const [isFilesOpen, setIsFilesOpen] = React.useState<boolean>(false);
  const [inspectorMode, setInspectorMode] = React.useState<InspectorMode>('closed');
  const [isInspectorExpanded, setIsInspectorExpanded] = React.useState<boolean>(false);
  const [isTraceOpen, setIsTraceOpen] = React.useState<boolean>(false);
  const [composerMode, setComposerMode] = React.useState<'search' | 'chat'>('search');
  const [composerSearchMode, setComposerSearchMode] = React.useState<SearchMatcherMode>('hybrid');
  const [connectModalInitialTab, setConnectModalInitialTab] = React.useState<
    'existing' | 'groups' | 'add'
  >('existing');
  const [isConnectRepoOpen, setIsConnectRepoOpen] = React.useState<boolean>(false);
  const [isModelManagerOpen, setIsModelManagerOpen] = React.useState<boolean>(false);

  const handleOpenConnectRepo = React.useCallback(() => {
    setConnectModalInitialTab('existing');
    setIsConnectRepoOpen(true);
  }, []);

  const handleOpenRepoGroups = React.useCallback(() => {
    setConnectModalInitialTab('groups');
    setIsConnectRepoOpen(true);
  }, []);

  const handleCloseConnectRepo = React.useCallback(() => {
    setIsConnectRepoOpen(false);
  }, []);

  const handleOpenModelManager = React.useCallback(() => {
    setIsModelManagerOpen(true);
  }, []);

  const handleCloseModelManager = React.useCallback(() => {
    setIsModelManagerOpen(false);
  }, []);

  const handleCloseFiles = React.useCallback(() => {
    setIsFilesOpen(false);
  }, []);

  const handleOpenFiles = React.useCallback(() => {
    setIsFilesOpen(true);
  }, []);

  const handleOpenAtlas = React.useCallback(() => {
    setInspectorMode('strata');
    setIsInspectorExpanded(false);
  }, []);

  const handleOpenTraceAudit = React.useCallback(() => {
    setIsTraceOpen(true);
  }, []);

  const handleCloseTraceAudit = React.useCallback(() => {
    setIsTraceOpen(false);
  }, []);

  const handleClearSession = React.useCallback(() => {
    agentRef.current.clearMessages?.();
    setIsTraceOpen(false);
  }, []);

  const handleSubmitQuery = React.useCallback(
    (query: string, options?: ResearchComposerSubmitOptions) => {
      void agentRef.current.submitQuery(query, {
        searchMode: options?.searchMode ?? composerSearchMode,
      });
    },
    [composerSearchMode]
  );

  const handleLoadWebLLM = React.useCallback(() => {
    void webLLMRef.current.loadModel();
  }, []);

  const handleSelectRepo = React.useCallback(
    async (repo: RepositoryItem, options?: { silent?: boolean; keepGroup?: boolean }) => {
      if (!options?.keepGroup) {
        setActiveGroup(null);
        try {
          if (typeof window !== 'undefined' && window.localStorage) {
            window.localStorage.removeItem(LAST_GROUP_STORAGE_KEY);
          }
        } catch {
          // Ignore storage restrictions
        }
      }
      setActiveRepo(repo);
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.setItem(LAST_REPO_STORAGE_KEY, repo.id);
        }
      } catch {
        // Ignore storage restrictions
      }
      setHealthRefreshTrigger((prev) => prev + 1);
      try {
        const chunks = await apiClient.getRepoChunks(repo.id, 3);
        let loadedChunks = chunks;
        if (chunks && chunks.length > 0) {
          if (agent.setActiveChunks) {
            agent.setActiveChunks(chunks);
          }
        } else {
          try {
            const fallback = await nemoIR.searchAstChunks('def ', { filePath: repo.path });
            if (fallback && fallback.length > 0 && agent.setActiveChunks) {
              agent.setActiveChunks(fallback);
              loadedChunks = fallback;
            }
          } catch (fallbackErr) {
            console.warn('Initial AST chunk search fallback encountered error:', fallbackErr);
          }
        }

        if (!options?.silent && agent.addMessage) {
          const count = loadedChunks?.length ?? 0;
          agent.addMessage({
            id: `sys-${Date.now()}`,
            role: 'assistant',
            content: `### Connected Repository: **${repo.name}**\n\nActive codebase connected (${count} initial definitions loaded in viewer). You can now ask questions about this codebase or browse functions and classes using the Explorer.`,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            synthesisMode: 'system',
          });
        }
      } catch (err) {
        console.error('Failed to load repo chunks:', err);
      }
    },
    [agent, nemoIR]
  );

  // Allow connecting a repository by ID (used by suggestion chips & auto-restore on mount)
  const handleConnectRepoById = React.useCallback(
    async (repoId: string, options?: { silent?: boolean; keepGroup?: boolean }) => {
      const repos = await apiClient.getRepositories();
      const target =
        repos.find(
          (r) =>
            r.id.toLowerCase() === repoId.toLowerCase() ||
            r.name.toLowerCase() === repoId.toLowerCase()
        ) || repos[0];
      if (target) {
        await handleSelectRepo(target, options);
      }
    },
    [handleSelectRepo]
  );
  connectRepoByIdRef.current = handleConnectRepoById;

  const handleCreateGroup = React.useCallback((name: string, repoIds: string[]): RepoGroup => {
    const created = createRepoGroupRecord(name, repoIds);
    setRepoGroups((prev) => {
      const next = [...prev, created];
      saveRepoGroups(next);
      return next;
    });
    return created;
  }, []);

  const handleDeleteGroup = React.useCallback((groupId: string) => {
    setRepoGroups((prev) => {
      const next = prev.filter((g) => g.id !== groupId);
      saveRepoGroups(next);
      return next;
    });
    setActiveGroup((current) => {
      if (current?.id === groupId) {
        try {
          if (typeof window !== 'undefined' && window.localStorage) {
            window.localStorage.removeItem(LAST_GROUP_STORAGE_KEY);
          }
        } catch {
          // Ignore storage restrictions
        }
        return null;
      }
      return current;
    });
  }, []);

  const handleSelectGroup = React.useCallback(
    async (group: RepoGroup, options?: { silent?: boolean }) => {
      setActiveGroup(group);
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.setItem(LAST_GROUP_STORAGE_KEY, group.id);
        }
      } catch {
        // Ignore storage restrictions
      }
      if (group.repoIds.length > 0) {
        await handleConnectRepoById(group.repoIds[0], { silent: true, keepGroup: true }).catch(
          () => {}
        );
      }
      if (!options?.silent && agent.addMessage) {
        agent.addMessage({
          id: `sys-${Date.now()}`,
          role: 'assistant',
          content: `### Active Repository Group: **${group.name}**\n\nSearching across **${group.repoIds.length} repositories** (${group.repoIds
            .map((id) => `\`${id}\``)
            .join(', ')}). Use the member switcher in the Files rail to browse individual repository trees or 3D Strata.`,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          synthesisMode: 'system',
        });
      }
    },
    [agent, handleConnectRepoById]
  );

  // Auto-connect to the last active group or repository stored in localStorage
  const hasAutoConnectedRef = React.useRef<boolean>(false);
  React.useEffect(() => {
    if (!autoConnectLastRepo || hasAutoConnectedRef.current) return;
    let savedRepoId: string | null = null;
    let savedGroupId: string | null = null;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        savedRepoId = window.localStorage.getItem(LAST_REPO_STORAGE_KEY);
        savedGroupId = window.localStorage.getItem(LAST_GROUP_STORAGE_KEY);
      }
    } catch {
      // Ignore storage restrictions
    }

    hasAutoConnectedRef.current = true;
    if (savedGroupId) {
      const savedGroup = repoGroups.find((g) => g.id === savedGroupId);
      if (savedGroup) {
        handleSelectGroup(savedGroup, { silent: true }).catch(() => {});
        return;
      }
    }
    handleConnectRepoById(savedRepoId || 'requests', { silent: true }).catch(() => {
      // Backend may be offline on initial load; user can connect manually once started
    });
  }, [autoConnectLastRepo, handleConnectRepoById, handleSelectGroup, repoGroups]);

  const triggerStrataFocus = React.useCallback((chunkId: string) => {
    setStrataFocusRequest((prev) => ({
      chunkId,
      nonce: (prev?.nonce ?? 0) + 1,
    }));
  }, []);

  const handleSelectChunk = React.useCallback(
    async (chunkId: string, lineNumber?: number) => {
      if (lineNumber !== undefined) {
        setInspectorMode('source');
        setTargetLineRequest((prev) => ({
          chunkId,
          line: lineNumber,
          nonce: (prev?.nonce ?? 0) + 1,
        }));
      } else {
        setInspectorMode((prev) => (prev === 'closed' ? 'source' : prev));
      }

      // 1. Direct match in activeChunks
      const directMatch = agent.activeChunks.find((c) => c.id === chunkId);
      if (directMatch) {
        agent.setSelectedChunkId(chunkId);
        triggerStrataFocus(chunkId);
        return;
      }

      // 2. Hydrate from backend if it's a historical citation or external identifier
      try {
        const chunk = await apiClient.getChunkById(chunkId);
        if (chunk) {
          if (agent.setActiveChunks) {
            agent.setActiveChunks([...agent.activeChunks, chunk]);
          }
          agent.setSelectedChunkId(chunk.id);
          if (lineNumber !== undefined) {
            setTargetLineRequest((prev) => ({
              chunkId: chunk.id,
              line: lineNumber,
              nonce: (prev?.nonce ?? 0) + 1,
            }));
          }
          triggerStrataFocus(chunk.id);
          return;
        }
      } catch {
        const parts = chunkId.split(':');
        const ident = parts.length > 1 ? parts[1] : chunkId;
        try {
          const resp = await apiClient.lookupEntity(ident);
          if (resp?.chunks && resp.chunks.length > 0) {
            const newChunk = resp.chunks[0];
            if (agent.setActiveChunks && !agent.activeChunks.some((c) => c.id === newChunk.id)) {
              agent.setActiveChunks([...agent.activeChunks, newChunk]);
            }
            agent.setSelectedChunkId(newChunk.id);
            triggerStrataFocus(newChunk.id);
            return;
          }
        } catch {
          // ignore
        }
      }

      // Fallback
      agent.setSelectedChunkId(chunkId);
      triggerStrataFocus(chunkId);
    },
    [agent, triggerStrataFocus]
  );

  const handleToggleFiles = React.useCallback(() => {
    setIsFilesOpen((prev) => !prev);
  }, []);

  const handleSelectInspectorMode = React.useCallback((mode: Exclude<InspectorMode, 'closed'>) => {
    setInspectorMode((prev) => {
      if (prev === mode) {
        setIsInspectorExpanded(false);
        return 'closed';
      }
      return mode;
    });
  }, []);

  const handleCloseInspector = React.useCallback(() => {
    setInspectorMode('closed');
    setIsInspectorExpanded(false);
  }, []);

  const handleToggleExpandInspector = React.useCallback(() => {
    setIsInspectorExpanded((prev) => !prev);
  }, []);

  const handleSelectTreeSymbol = React.useCallback(
    async (symbol: FileSymbolNode) => {
      setInspectorMode((prev) => (prev === 'closed' ? 'source' : prev));
      const existing = agent.activeChunks.find(
        (c) => c.id === symbol.id || c.identifier === symbol.identifier
      );
      if (existing) {
        agent.setSelectedChunkId(existing.id);
        triggerStrataFocus(existing.id);
        return;
      }

      try {
        const chunk = await apiClient.getChunkById(symbol.id);
        if (chunk) {
          if (agent.setActiveChunks && !agent.activeChunks.some((c) => c.id === chunk.id)) {
            agent.setActiveChunks([...agent.activeChunks, chunk]);
          }
          agent.setSelectedChunkId(chunk.id);
          triggerStrataFocus(chunk.id);
          return;
        }
      } catch {
        // Fallback to symbol identifier lookup below
      }

      try {
        const resp = await apiClient.lookupEntity(symbol.identifier);
        if (resp?.chunks && resp.chunks.length > 0) {
          const target = resp.chunks.find((c) => c.id === symbol.id) ?? resp.chunks[0];
          if (agent.setActiveChunks && !agent.activeChunks.some((c) => c.id === target.id)) {
            agent.setActiveChunks([...agent.activeChunks, target]);
          }
          agent.setSelectedChunkId(target.id);
          triggerStrataFocus(target.id);
        }
      } catch (err) {
        console.warn('Unable to hydrate tree symbol:', err);
      }
    },
    [agent, triggerStrataFocus]
  );

  const handleSelectCall = React.useCallback(
    async (callIdentifier: string): Promise<boolean> => {
      const cleanName = callIdentifier.replace(/^self\./, '');
      const currentChunk = agent.activeChunks.find((c) => c.id === agent.selectedChunkId);
      const currentClassPrefix = currentChunk?.identifier.includes('.')
        ? currentChunk.identifier.split('.')[0]
        : null;

      // Step 1: Check if callee is already present in agent.activeChunks (prefer same class/file)
      const localCandidates = agent.activeChunks.filter(
        (c) =>
          c.identifier === callIdentifier ||
          c.identifier === cleanName ||
          c.identifier.endsWith(`.${cleanName}`) ||
          cleanName.endsWith(`.${c.identifier}`) ||
          (callIdentifier.startsWith('self.') && c.identifier.endsWith(`.${cleanName}`))
      );

      const localMatch =
        localCandidates.find((c) => currentClassPrefix && c.identifier === `${currentClassPrefix}.${cleanName}`) ||
        localCandidates.find((c) => currentChunk && c.filePath === currentChunk.filePath) ||
        localCandidates[0];

      if (localMatch) {
        agent.setSelectedChunkId(localMatch.id);
        triggerStrataFocus(localMatch.id);
        return true;
      }

      // Step 2: If not in active chunks, invoke apiClient.lookupEntity(cleanName)
      try {
        const resp = await apiClient.lookupEntity(cleanName);
        if (resp && resp.chunks && resp.chunks.length > 0) {
          const preferred =
            resp.chunks.find((c) => currentClassPrefix && c.identifier === `${currentClassPrefix}.${cleanName}`) ||
            resp.chunks.find((c) => currentChunk && c.filePath === currentChunk.filePath) ||
            resp.chunks[0];
          const newChunks = resp.chunks.filter(
            (rc) => !agent.activeChunks.some((c) => c.id === rc.id)
          );
          if (agent.setActiveChunks && newChunks.length > 0) {
            agent.setActiveChunks([...agent.activeChunks, ...newChunks]);
          }
          agent.setSelectedChunkId(preferred.id);
          triggerStrataFocus(preferred.id);
          return true;
        }
      } catch (err) {
        console.warn(`Entity lookup failed for ${callIdentifier}:`, err);
      }
      return false;
    },
    [agent, triggerStrataFocus]
  );

  const handleAddChunk = React.useCallback(
    (newChunk: any) => {
      if (!agent.activeChunks.some((c) => c.id === newChunk.id)) {
        if (agent.setActiveChunks) {
          agent.setActiveChunks([...agent.activeChunks, newChunk]);
        }
      }
      agent.setSelectedChunkId(newChunk.id);
      triggerStrataFocus(newChunk.id);
    },
    [agent, triggerStrataFocus]
  );

  const handleSelectTreeSymbolProp = React.useCallback(
    (symbol: FileSymbolNode) => {
      void handleSelectTreeSymbol(symbol);
    },
    [handleSelectTreeSymbol]
  );

  const handleSelectChunkDirect = React.useCallback(
    (chunkId: string) => {
      void handleSelectChunk(chunkId);
    },
    [handleSelectChunk]
  );

  const handleSelectChunkLine = React.useCallback(
    (chunkId: string, lineNumber?: number) => {
      void handleSelectChunk(chunkId, lineNumber);
    },
    [handleSelectChunk]
  );

  const handleChangeInspectorMode = React.useCallback((mode: Exclude<InspectorMode, 'closed'>) => {
    setInspectorMode(mode);
  }, []);

  const handleRepoIndexed = React.useCallback(
    async (stats: { repoId?: string; repoPath: string }) => {
      invalidateStrataGraphCache(stats.repoId);
      setHealthRefreshTrigger((prev) => prev + 1);
      try {
        const initialFound = await nemoIR.searchAstChunks('def ', { filePath: stats.repoPath });
        if (initialFound && initialFound.length > 0 && agent.setActiveChunks) {
          agent.setActiveChunks(initialFound);
        }
      } catch {
        // ignore
      }
    },
    [agent, nemoIR]
  );

  // Scope 3D Strata highlights to the most recent assistant message with citations
  // so earlier queries don't permanently highlight unrelated nodes across the architecture.
  const citedChunkIds = React.useMemo(() => {
    for (let i = agent.messages.length - 1; i >= 0; i--) {
      const msg = agent.messages[i];
      if (msg.role === 'assistant' && msg.citedChunks && msg.citedChunks.length > 0) {
        return [...msg.citedChunks];
      }
    }
    return [];
  }, [agent.messages]);

  const selectedModelLabel = React.useMemo(
    () => getSlmShortLabel(webLLM.currentModel),
    [webLLM.currentModel]
  );

  const traceAvailable =
    (agent.timeline?.length ?? 0) > 0 || Boolean(agent.traceBytes) || Boolean(nemoIR.provenance);

  // Keyboard shortcuts: Cmd/Ctrl+K or '/' focuses prompt, Cmd/Ctrl+\ toggles Files, Cmd/Ctrl+E toggles Inspector
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isCtrlOrMeta = e.metaKey || e.ctrlKey;

      if (isCtrlOrMeta && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (isInspectorExpanded) setIsInspectorExpanded(false);
        setTimeout(() => {
          const textarea = document.querySelector<HTMLTextAreaElement>('[data-testid="chat-input-textarea"]');
          textarea?.focus();
        }, 50);
      } else if (isCtrlOrMeta && e.key === '\\') {
        e.preventDefault();
        setIsFilesOpen((prev) => !prev);
      } else if (isCtrlOrMeta && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        setInspectorMode((prev) => {
          if (prev === 'closed') return 'source';
          setIsInspectorExpanded(false);
          return 'closed';
        });
      } else if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'TEXTAREA' &&
        document.activeElement?.tagName !== 'INPUT'
      ) {
        e.preventDefault();
        if (isInspectorExpanded) setIsInspectorExpanded(false);
        setTimeout(() => {
          const textarea = document.querySelector<HTMLTextAreaElement>('[data-testid="chat-input-textarea"]');
          textarea?.focus();
        }, 50);
      } else if (e.key === 'Escape' && isInspectorExpanded && !isTraceOpen && !isConnectRepoOpen && !isModelManagerOpen) {
        setIsInspectorExpanded(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isInspectorExpanded, isTraceOpen, isConnectRepoOpen, isModelManagerOpen]);

  return (
    <div className="h-screen w-screen flex flex-col bg-canvas text-ink overflow-hidden select-text font-sans">
      <StudioTopbar
        webLLM={webLLM}
        nemoIR={nemoIR}
        agentStatus={agent.agentStatus}
        activeRepo={activeRepo}
        activeGroup={activeGroup}
        healthRefreshTrigger={healthRefreshTrigger}
        onBackendHealthChange={handleBackendHealthChange}
        isFilesOpen={isFilesOpen}
        onToggleFiles={handleToggleFiles}
        inspectorMode={inspectorMode}
        onSelectInspectorMode={handleSelectInspectorMode}
        hasConversation={agent.messages.length > 0}
        onClearSession={handleClearSession}
        onOpenConnectRepo={handleOpenConnectRepo}
        onOpenModelManager={handleOpenModelManager}
        theme={theme}
        onToggleTheme={toggleTheme}
      />

      {/* Actionable Prompt when Local FastAPI Backend is Not Running */}
      {isBackendOffline && (
        <div
          data-testid="backend-offline-banner"
          role="alert"
          className="px-4 py-1.5 bg-warn-tint border-b border-warn-border text-xs flex flex-wrap items-center justify-between gap-2 shrink-0"
        >
          <div className="flex flex-wrap items-center gap-2 text-ink">
            <span className="font-semibold text-warn">Local Backend Required:</span>
            <span>Start the FastAPI server on port 8000 to index &amp; search repositories:</span>
            <code className="px-2 py-0.5 rounded bg-canvas border border-subtle font-mono text-[11px] text-accent select-all">
              uvicorn app.main:app --app-dir backend --port 8000
            </code>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard?.writeText('uvicorn app.main:app --app-dir backend --port 8000');
                  setCopiedBackendCmd(true);
                  setTimeout(() => setCopiedBackendCmd(false), 2000);
                } catch {
                  // Ignore clipboard restrictions
                }
              }}
              className="px-2 py-0.5 rounded bg-panel hover:bg-elevated border border-subtle text-ink-secondary hover:text-ink text-[11px] cursor-pointer transition-colors"
            >
              {copiedBackendCmd ? 'Copied!' : 'Copy'}
            </button>
          </div>
          <button
            type="button"
            data-testid="retry-backend-btn"
            onClick={() => setHealthRefreshTrigger((t) => t + 1)}
            className="px-2.5 py-1 rounded-md bg-accent-solid hover:bg-accent-solid-hover text-on-solid font-medium text-[11px] cursor-pointer transition-colors shrink-0 emil-press"
          >
            Retry Connection
          </button>
        </div>
      )}

      <StudioShell
        isFilesOpen={isFilesOpen}
        onCloseFiles={handleCloseFiles}
        inspectorMode={inspectorMode}
        isInspectorExpanded={isInspectorExpanded}
        onSelectInspectorMode={handleSelectInspectorMode}
        onToggleFiles={handleToggleFiles}
        filesRail={
          <div className="h-full flex flex-col min-h-0">
            {activeGroup && activeGroup.repoIds.length > 1 && (
              <div
                data-testid="group-member-switcher"
                className="px-2.5 py-2 bg-chrome border-b border-subtle space-y-1.5 shrink-0"
              >
                <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-ink-muted">
                  <span className="truncate">Group: {activeGroup.name}</span>
                  <button
                    type="button"
                    onClick={handleOpenRepoGroups}
                    className="text-accent hover:text-accent-strong cursor-pointer shrink-0"
                  >
                    Edit
                  </button>
                </div>
                <div className="flex flex-wrap gap-1">
                  {activeGroup.repoIds.map((memberId) => {
                    const isMemberSelected = activeRepo?.id === memberId;
                    return (
                      <button
                        key={memberId}
                        type="button"
                        data-testid={`group-member-btn-${memberId}`}
                        onClick={() =>
                          void handleConnectRepoById(memberId, { silent: true, keepGroup: true })
                        }
                        className={`px-2 py-0.5 rounded text-[10.5px] font-mono transition-colors cursor-pointer ${
                          isMemberSelected
                            ? 'bg-accent-tint text-accent border border-accent-border'
                            : 'bg-panel text-ink-muted hover:text-ink border border-subtle'
                        }`}
                      >
                        {memberId}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <div className="flex-1 min-h-0">
              <RepoFileTree
                repoId={activeRepo?.id ?? null}
                activeChunkId={agent.selectedChunkId}
                onSelectSymbol={handleSelectTreeSymbolProp}
                onClose={handleCloseFiles}
              />
            </div>
          </div>
        }
        researchCanvas={
          <div className="flex-1 min-h-0 flex flex-col bg-canvas">
            <ResearchFeed
              messages={agent.messages}
              chunks={agent.activeChunks}
              status={agent.agentStatus}
              streamingTokens={agent.streamingTokens}
              activeRepo={activeRepo}
              activeGroup={activeGroup}
              webLLMStatus={webLLM.status}
              selectedModelLabel={selectedModelLabel}
              traceAvailable={traceAvailable}
              onSelectChunk={handleSelectChunkDirect}
              onSelectChunkLine={handleSelectChunkLine}
              onSelectPrompt={handleSubmitQuery}
              onCancel={agent.cancelQuery}
              onOpenConnectRepo={handleOpenConnectRepo}
              onOpenFiles={handleOpenFiles}
              onOpenAtlas={handleOpenAtlas}
              onLoadWebLLM={handleLoadWebLLM}
              onOpenTraceAudit={handleOpenTraceAudit}
            />
            <ResearchComposer
              status={agent.agentStatus}
              onSubmit={handleSubmitQuery}
              onCancel={agent.cancelQuery}
              activeRepoName={activeRepo?.name}
              activeGroup={activeGroup}
              onOpenRepoGroups={handleOpenRepoGroups}
              hasActiveRepo={Boolean(activeRepo || activeGroup)}
              webLLMStatus={webLLM.status}
              selectedModelLabel={selectedModelLabel}
              webLLMProgress={webLLM.progress}
              activeMode={composerMode}
              onModeChange={setComposerMode}
              searchMode={composerSearchMode}
              onSearchModeChange={setComposerSearchMode}
            />
          </div>
        }
        evidenceInspector={
          inspectorMode !== 'closed' ? (
            <EvidenceInspector
              mode={inspectorMode}
              onChangeMode={handleChangeInspectorMode}
              onClose={handleCloseInspector}
              isExpanded={isInspectorExpanded}
              onToggleExpand={handleToggleExpandInspector}
              chunks={agent.activeChunks}
              selectedChunkId={agent.selectedChunkId}
              onSelectChunk={handleSelectChunkDirect}
              onSelectCall={handleSelectCall}
              onOpenConnectRepo={handleOpenConnectRepo}
              onOpenFiles={handleOpenFiles}
              activeRepoId={activeRepo?.id}
              activeGroup={activeGroup}
              onAddChunk={handleAddChunk}
              citedChunks={citedChunkIds}
              focusRequest={strataFocusRequest}
              targetLineRequest={targetLineRequest}
            />
          ) : null
        }
      />

      {/* Codebase Repository Hub Modal */}
      {isConnectRepoOpen && (
        <ConnectRepoModal
          isOpen={isConnectRepoOpen}
          onClose={handleCloseConnectRepo}
          initialTab={connectModalInitialTab}
          activeRepoId={activeRepo?.id}
          onSelectRepo={handleSelectRepo}
          onIndexed={handleRepoIndexed}
          groups={repoGroups}
          activeGroupId={activeGroup?.id ?? null}
          onCreateGroup={handleCreateGroup}
          onDeleteGroup={handleDeleteGroup}
          onSelectGroup={handleSelectGroup}
        />
      )}

      {/* Edge SLM Model Manager Modal */}
      {isModelManagerOpen && (
        <ModelManagerModal
          isOpen={isModelManagerOpen}
          onClose={handleCloseModelManager}
          webLLM={webLLM}
        />
      )}

      {/* Workflow Trace & Audit Modal */}
      {isTraceOpen && (
        <React.Suspense fallback={null}>
          <LazyTraceAuditModal
            isOpen={isTraceOpen}
            onClose={handleCloseTraceAudit}
            timeline={agent.timeline}
            traceBytes={agent.traceBytes}
            provenance={nemoIR.provenance}
            onExportTrace={agent.exportTrace}
          />
        </React.Suspense>
      )}
    </div>
  );
};

export default App;
