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
  SearchScopeMode,
  TurnTraceSnapshot,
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
  autoConnectLastRepo = false,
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

  const [inspectorMode, setInspectorMode] = React.useState<InspectorMode>('closed');
  const [codeFocusNonce, setCodeFocusNonce] = React.useState<number>(0);
  const lastActiveCodeTabRef = React.useRef<Exclude<InspectorMode, 'closed'> | null>(null);
  const [isInspectorExpanded, setIsInspectorExpanded] = React.useState<boolean>(false);
  const [isExpandedFilesPinned, setIsExpandedFilesPinned] = React.useState<boolean>(true);
  const [isTraceOpen, setIsTraceOpen] = React.useState<boolean>(false);
  const [activeTraceSnapshot, setActiveTraceSnapshot] = React.useState<TurnTraceSnapshot | null>(null);
  const [composerMode, setComposerMode] = React.useState<'search' | 'chat'>('search');
  const [composerSearchMode, setComposerSearchMode] = React.useState<SearchMatcherMode>('hybrid');
  const [composerScopeMode, setComposerScopeMode] = React.useState<SearchScopeMode>('active');
  const [repoSwitchNonce, setRepoSwitchNonce] = React.useState<number>(0);
  const [reconnectNonce, setReconnectNonce] = React.useState<number>(0);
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

  const handleOpenFiles = React.useCallback(() => {
    lastActiveCodeTabRef.current = 'files';
    setInspectorMode('files');
    setCodeFocusNonce((n) => n + 1);
  }, []);

  const handleOpenAtlas = React.useCallback(() => {
    lastActiveCodeTabRef.current = 'strata';
    setInspectorMode('strata');
    setIsInspectorExpanded(false);
    setCodeFocusNonce((n) => n + 1);
  }, []);

  const handleOpenTraceAudit = React.useCallback((snapshot?: TurnTraceSnapshot) => {
    setActiveTraceSnapshot(snapshot ?? null);
    setIsTraceOpen(true);
  }, []);

  const handleCloseTraceAudit = React.useCallback(() => {
    setIsTraceOpen(false);
    setActiveTraceSnapshot(null);
  }, []);

  const handleClearSession = React.useCallback(() => {
    agentRef.current.clearMessages?.();
    setIsTraceOpen(false);
    setActiveTraceSnapshot(null);
  }, []);

  const handleSubmitQuery = React.useCallback(
    (query: string, options?: ResearchComposerSubmitOptions) => {
      void agentRef.current.submitQuery(query, {
        searchMode: options?.searchMode ?? composerSearchMode,
        scopeMode: options?.scopeMode ?? composerScopeMode,
      });
    },
    [composerSearchMode, composerScopeMode]
  );

  const handleLoadWebLLM = React.useCallback(() => {
    void webLLMRef.current.loadModel();
  }, []);

  const handleDisconnectRepo = React.useCallback(() => {
    setActiveRepo(null);
    setActiveGroup(null);
    setTargetLineRequest(null);
    setStrataFocusRequest(null);
    setRepoSwitchNonce((n) => n + 1);
    lastActiveCodeTabRef.current = null;
    agentRef.current.setActiveChunks?.([]);
    agentRef.current.resetRepoContext?.();
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(LAST_REPO_STORAGE_KEY);
        window.localStorage.removeItem(LAST_GROUP_STORAGE_KEY);
      }
    } catch {
      // Ignore storage restrictions
    }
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
      setTargetLineRequest(null);
      setStrataFocusRequest(null);
      setRepoSwitchNonce((n) => n + 1);
      agentRef.current.resetRepoContext?.();
      if (!options?.silent) {
        try {
          if (typeof window !== 'undefined' && window.localStorage) {
            window.localStorage.setItem(LAST_REPO_STORAGE_KEY, repo.id);
          }
        } catch {
          // Ignore storage restrictions
        }
      }
      setHealthRefreshTrigger((prev) => prev + 1);
      try {
        const chunks = await apiClient.getRepoChunks(repo.id, 5);
        const loadedChunks = Array.isArray(chunks) ? chunks : [];
        // Unconditionally replace activeChunks so stale chunks from a previous repo never linger
        agentRef.current.setActiveChunks?.(loadedChunks);

        const hasPriorConversation = agentRef.current.messages.some((m) => m.role === 'user');
        if (!options?.silent && hasPriorConversation && agentRef.current.addMessage) {
          agentRef.current.addMessage({
            id: `repo-switch-${Date.now()}`,
            role: 'system',
            content: `Switched to **${repo.name}** (${loadedChunks.length} definitions loaded)`,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            synthesisMode: 'system',
          });
        }
      } catch (err) {
        console.error('Failed to load repo chunks:', err);
        agentRef.current.setActiveChunks?.([]);
      }
    },
    []
  );

  // Allow connecting a repository by ID (used by suggestion chips & auto-restore on mount)
  const handleConnectRepoById = React.useCallback(
    async (
      repoId: string,
      options?: { silent?: boolean; keepGroup?: boolean; allowFallback?: boolean }
    ) => {
      const repos = await apiClient.getRepositories();
      const exactMatch = repos.find(
        (r) =>
          r.id.toLowerCase() === repoId.toLowerCase() ||
          r.name.toLowerCase() === repoId.toLowerCase()
      );
      const target = exactMatch || (options?.allowFallback ? repos[0] : undefined);
      if (target) {
        await handleSelectRepo(target, options);
      } else if (!options?.silent && agentRef.current.addMessage) {
        agentRef.current.addMessage({
          id: `sys-missing-${Date.now()}`,
          role: 'assistant',
          content: `### Repository Not Found: \`${repoId}\`\n\nNo indexed repository matched \`${repoId}\`. Open **Connect Repo** in the top bar to select or index a repository.`,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          synthesisMode: 'system',
        });
      }
    },
    [handleSelectRepo]
  );
  connectRepoByIdRef.current = handleConnectRepoById;

  const handleDeleteRepo = React.useCallback(async (repoId: string) => {
    await apiClient.deleteRepository(repoId);
    invalidateStrataGraphCache(repoId);
    setHealthRefreshTrigger((prev) => prev + 1);

    setRepoGroups((prev) => {
      const pruned = prev
        .map((g) => ({ ...g, repoIds: g.repoIds.filter((id) => id !== repoId) }))
        .filter((g) => g.repoIds.length >= 2);
      saveRepoGroups(pruned);
      return pruned;
    });

    setActiveGroup((current) => {
      if (!current || !current.repoIds.includes(repoId)) return current;
      const remaining = current.repoIds.filter((id) => id !== repoId);
      if (remaining.length < 2) {
        try {
          window.localStorage?.removeItem(LAST_GROUP_STORAGE_KEY);
        } catch {
          // ignore
        }
        return null;
      }
      return { ...current, repoIds: remaining };
    });

    setActiveRepo((current) => {
      if (current?.id !== repoId) return current;
      try {
        window.localStorage?.removeItem(LAST_REPO_STORAGE_KEY);
      } catch {
        // ignore
      }
      agentRef.current.setActiveChunks?.([]);
      agentRef.current.resetRepoContext?.();
      setRepoSwitchNonce((n) => n + 1);
      return null;
    });
  }, []);

  const handleExitGroup = React.useCallback(() => {
    setActiveGroup(null);
    try {
      window.localStorage?.removeItem(LAST_GROUP_STORAGE_KEY);
    } catch {
      // ignore
    }
    agentRef.current.resetRepoContext?.();
    setRepoSwitchNonce((n) => n + 1);
  }, []);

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
        await handleConnectRepoById(group.repoIds[0], {
          silent: true,
          keepGroup: true,
          allowFallback: false,
        }).catch(() => {});
      }
      const hasPriorConversation = agentRef.current.messages.some((m) => m.role === 'user');
      if (!options?.silent && hasPriorConversation && agentRef.current.addMessage) {
        agentRef.current.addMessage({
          id: `repo-switch-group-${Date.now()}`,
          role: 'system',
          content: `Switched to group **${group.name}** (${group.repoIds.length} repositories)`,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          synthesisMode: 'system',
        });
      }
    },
    [handleConnectRepoById]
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
    if (savedRepoId) {
      handleConnectRepoById(savedRepoId, {
        silent: true,
        allowFallback: false,
      }).catch(() => {
        // Backend may be offline on initial load; user can connect manually once started
      });
    }
  }, [autoConnectLastRepo, handleConnectRepoById, handleSelectGroup, repoGroups]);

  const triggerStrataFocus = React.useCallback((chunkId: string) => {
    setStrataFocusRequest((prev) => ({
      chunkId,
      nonce: (prev?.nonce ?? 0) + 1,
    }));
  }, []);

  const handleSelectChunk = React.useCallback(
    async (chunkId: string, lineNumber?: number) => {
      const currentAgent = agentRef.current;
      setCodeFocusNonce((n) => n + 1);
      if (lineNumber !== undefined) {
        lastActiveCodeTabRef.current = 'source';
        setInspectorMode('source');
        setTargetLineRequest((prev) => ({
          chunkId,
          line: lineNumber,
          nonce: (prev?.nonce ?? 0) + 1,
        }));
      } else {
        setInspectorMode((prev) => {
          const next = prev === 'closed' || prev === 'files' ? 'source' : prev;
          lastActiveCodeTabRef.current = next;
          return next;
        });
      }

      // 1. Direct match in activeChunks
      const directMatch = currentAgent.activeChunks.find((c) => c.id === chunkId);
      if (directMatch) {
        currentAgent.setSelectedChunkId(chunkId);
        triggerStrataFocus(chunkId);
        return;
      }

      // 1b. Historical session chunk cache (earlier turns in the same session)
      const cachedHistorical = currentAgent.chunkCacheById?.[chunkId];
      if (cachedHistorical) {
        currentAgent.setActiveChunks?.([...currentAgent.activeChunks, cachedHistorical]);
        currentAgent.setSelectedChunkId(cachedHistorical.id);
        triggerStrataFocus(cachedHistorical.id);
        return;
      }

      // 2. Hydrate from backend if it's a historical citation or external identifier
      try {
        const chunk = await apiClient.getChunkById(chunkId);
        if (chunk) {
          const latestAgent = agentRef.current;
          if (latestAgent.setActiveChunks) {
            latestAgent.setActiveChunks([...latestAgent.activeChunks, chunk]);
          }
          latestAgent.setSelectedChunkId(chunk.id);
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
            const latestAgent = agentRef.current;
            if (latestAgent.setActiveChunks && !latestAgent.activeChunks.some((c) => c.id === newChunk.id)) {
              latestAgent.setActiveChunks([...latestAgent.activeChunks, newChunk]);
            }
            latestAgent.setSelectedChunkId(newChunk.id);
            triggerStrataFocus(newChunk.id);
            return;
          }
        } catch {
          // ignore
        }
      }

      // Fallback
      agentRef.current.setSelectedChunkId(chunkId);
      triggerStrataFocus(chunkId);
    },
    [triggerStrataFocus]
  );

  const handleToggleCodePanel = React.useCallback(() => {
    setInspectorMode((prev) => {
      if (prev !== 'closed') {
        setIsInspectorExpanded(false);
        return 'closed';
      }
      const hasSelectedSymbol = Boolean(
        agentRef.current.selectedChunkId || agentRef.current.activeChunks.length > 0
      );
      const nextMode: Exclude<InspectorMode, 'closed'> =
        lastActiveCodeTabRef.current ?? (hasSelectedSymbol ? 'source' : 'files');
      lastActiveCodeTabRef.current = nextMode;
      return nextMode;
    });
  }, []);

  const handleSelectInspectorMode = React.useCallback((mode: Exclude<InspectorMode, 'closed'>) => {
    setInspectorMode((prev) => {
      if (prev === mode) {
        setIsInspectorExpanded(false);
        return 'closed';
      }
      lastActiveCodeTabRef.current = mode;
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

  const handleToggleExpandedFiles = React.useCallback(() => {
    setIsExpandedFilesPinned((prev) => !prev);
  }, []);

  const handleSelectTreeSymbol = React.useCallback(
    async (symbol: FileSymbolNode) => {
      const currentAgent = agentRef.current;
      lastActiveCodeTabRef.current = 'source';
      setInspectorMode('source');
      setCodeFocusNonce((n) => n + 1);
      const existing = currentAgent.activeChunks.find(
        (c) => c.id === symbol.id || c.identifier === symbol.identifier
      );
      if (existing) {
        currentAgent.setSelectedChunkId(existing.id);
        triggerStrataFocus(existing.id);
        return;
      }

      try {
        const chunk = await apiClient.getChunkById(symbol.id);
        if (chunk) {
          const latestAgent = agentRef.current;
          if (latestAgent.setActiveChunks && !latestAgent.activeChunks.some((c) => c.id === chunk.id)) {
            latestAgent.setActiveChunks([...latestAgent.activeChunks, chunk]);
          }
          latestAgent.setSelectedChunkId(chunk.id);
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
          const latestAgent = agentRef.current;
          if (latestAgent.setActiveChunks && !latestAgent.activeChunks.some((c) => c.id === target.id)) {
            latestAgent.setActiveChunks([...latestAgent.activeChunks, target]);
          }
          latestAgent.setSelectedChunkId(target.id);
          triggerStrataFocus(target.id);
        }
      } catch (err) {
        console.warn('Unable to hydrate tree symbol:', err);
      }
    },
    [triggerStrataFocus]
  );

  const handleSelectCall = React.useCallback(
    async (callIdentifier: string): Promise<boolean> => {
      const currentAgent = agentRef.current;
      const cleanName = callIdentifier.replace(/^self\./, '');
      const currentChunk = currentAgent.activeChunks.find((c) => c.id === currentAgent.selectedChunkId);
      const currentClassPrefix = currentChunk?.identifier.includes('.')
        ? currentChunk.identifier.split('.')[0]
        : null;

      // Step 1: Check if callee is already present in activeChunks (prefer same class/file)
      const localCandidates = currentAgent.activeChunks.filter(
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
        currentAgent.setSelectedChunkId(localMatch.id);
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
          const latestAgent = agentRef.current;
          const newChunks = resp.chunks.filter(
            (rc) => !latestAgent.activeChunks.some((c) => c.id === rc.id)
          );
          if (latestAgent.setActiveChunks && newChunks.length > 0) {
            latestAgent.setActiveChunks([...latestAgent.activeChunks, ...newChunks]);
          }
          latestAgent.setSelectedChunkId(preferred.id);
          triggerStrataFocus(preferred.id);
          return true;
        }
      } catch (err) {
        console.warn(`Entity lookup failed for ${callIdentifier}:`, err);
      }
      return false;
    },
    [triggerStrataFocus]
  );

  const handleAddChunk = React.useCallback(
    (newChunk: any) => {
      const latestAgent = agentRef.current;
      if (!latestAgent.activeChunks.some((c) => c.id === newChunk.id)) {
        if (latestAgent.setActiveChunks) {
          latestAgent.setActiveChunks([...latestAgent.activeChunks, newChunk]);
        }
      }
      latestAgent.setSelectedChunkId(newChunk.id);
      triggerStrataFocus(newChunk.id);
    },
    [triggerStrataFocus]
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
    lastActiveCodeTabRef.current = mode;
    setInspectorMode(mode);
  }, []);

  const handleRepoIndexed = React.useCallback(
    (stats: { repoId?: string; repoPath: string }) => {
      invalidateStrataGraphCache(stats.repoId);
      setHealthRefreshTrigger((prev) => prev + 1);
    },
    []
  );

  // Scope 3D Strata highlights to the most recent assistant message with citations
  // after the last repo switch so switching repos never highlights stale nodes.
  const citedChunkIds = React.useMemo(() => {
    for (let i = agent.messages.length - 1; i >= 0; i--) {
      const msg = agent.messages[i];
      if (msg.role === 'system' && msg.id.startsWith('repo-switch-')) {
        break;
      }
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

  // Keyboard shortcuts: Cmd/Ctrl+K or '/' focuses prompt, Cmd/Ctrl+\ opens Files (or toggles expanded Files sidebar), Cmd/Ctrl+E toggles Code panel
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Do not hijack keyboard focus or toggle drawers while any modal dialog is open
      if (isConnectRepoOpen || isModelManagerOpen || isTraceOpen) {
        return;
      }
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
        if (inspectorMode === 'source' && isInspectorExpanded) {
          setIsExpandedFilesPinned((prev) => !prev);
        } else {
          setInspectorMode((prev) => {
            if (prev === 'files') {
              setIsInspectorExpanded(false);
              return 'closed';
            }
            lastActiveCodeTabRef.current = 'files';
            return 'files';
          });
        }
      } else if (isCtrlOrMeta && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        handleToggleCodePanel();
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
      } else if (e.key === 'Escape' && isInspectorExpanded) {
        setIsInspectorExpanded(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isInspectorExpanded,
    inspectorMode,
    handleToggleCodePanel,
    isTraceOpen,
    isConnectRepoOpen,
    isModelManagerOpen,
  ]);

  const handleSelectGroupMember = React.useCallback(
    (memberId: string) => {
      void handleConnectRepoById(memberId, { silent: true, keepGroup: true });
    },
    [handleConnectRepoById]
  );

  const hasConversation = React.useMemo(
    () =>
      agent.messages.some(
        (m) => m.role === 'user' || (m.id !== 'welcome-msg' && m.synthesisMode !== 'system')
      ),
    [agent.messages]
  );

  return (
    <div className="h-dvh w-full flex flex-col bg-canvas text-ink overflow-hidden select-text font-sans">
      <StudioTopbar
        webLLM={webLLM}
        nemoIR={nemoIR}
        agentStatus={agent.agentStatus}
        activeRepo={activeRepo}
        activeGroup={activeGroup}
        healthRefreshTrigger={healthRefreshTrigger}
        onBackendHealthChange={handleBackendHealthChange}
        inspectorMode={inspectorMode}
        onToggleCodePanel={handleToggleCodePanel}
        onSelectInspectorMode={handleSelectInspectorMode}
        hasConversation={hasConversation}
        onClearSession={handleClearSession}
        onOpenConnectRepo={handleOpenConnectRepo}
        onOpenModelManager={handleOpenModelManager}
        onQuickLoadWebLLM={handleLoadWebLLM}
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
            onClick={() => {
              setHealthRefreshTrigger((t) => t + 1);
              setReconnectNonce((n) => n + 1);
              if (!activeRepo && !activeGroup && autoConnectLastRepo) {
                let savedRepoId: string | null = null;
                try {
                  savedRepoId = window.localStorage?.getItem(LAST_REPO_STORAGE_KEY) ?? null;
                } catch {
                  // ignore
                }
                if (savedRepoId) {
                  void handleConnectRepoById(savedRepoId, {
                    silent: true,
                    allowFallback: false,
                  }).catch(() => {});
                }
              }
            }}
            className="px-2.5 py-1 rounded-md bg-accent-solid hover:bg-accent-solid-hover text-on-solid font-medium text-[11px] cursor-pointer transition-colors shrink-0 emil-press"
          >
            Retry Connection
          </button>
        </div>
      )}

      <StudioShell
        inspectorMode={inspectorMode}
        isInspectorExpanded={isInspectorExpanded}
        codeFocusNonce={codeFocusNonce}
        onOpenCodePanel={handleToggleCodePanel}
        onSelectInspectorMode={handleSelectInspectorMode}
        researchCanvas={
          <div className="flex-1 min-h-0 flex flex-col bg-canvas">
            <ResearchFeed
              messages={agent.messages}
              chunks={agent.activeChunks}
              chunkCacheById={agent.chunkCacheById}
              status={agent.agentStatus}
              streamingTokens={agent.streamingTokens}
              explainingMessageId={agent.explainingMessageId}
              activeRepo={activeRepo}
              activeGroup={activeGroup}
              webLLMStatus={webLLM.status}
              webLLMProgress={webLLM.progress}
              isWebGPUSupported={webLLM.isWebGPUSupported}
              selectedModelLabel={selectedModelLabel}
              traceAvailable={traceAvailable}
              onSelectChunk={handleSelectChunkDirect}
              onSelectChunkLine={handleSelectChunkLine}
              onSelectPrompt={handleSubmitQuery}
              onExplainMessage={agent.explainMessage}
              onCancel={agent.cancelQuery}
              onOpenConnectRepo={handleOpenConnectRepo}
              onDisconnectRepo={handleDisconnectRepo}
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
              onLoadWebLLM={handleLoadWebLLM}
              activeMode={composerMode}
              onModeChange={setComposerMode}
              searchMode={composerSearchMode}
              onSearchModeChange={setComposerSearchMode}
              scopeMode={composerScopeMode}
              onScopeModeChange={setComposerScopeMode}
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
              onSelectTreeSymbol={handleSelectTreeSymbolProp}
              onOpenConnectRepo={handleOpenConnectRepo}
              onOpenFiles={handleOpenFiles}
              onOpenRepoGroups={handleOpenRepoGroups}
              isExpandedFilesPinned={isExpandedFilesPinned}
              onToggleExpandedFiles={handleToggleExpandedFiles}
              activeRepoId={activeRepo?.id}
              activeRepo={activeRepo}
              activeGroup={activeGroup}
              onSelectGroupMember={handleSelectGroupMember}
              onAddChunk={handleAddChunk}
              citedChunks={citedChunkIds}
              focusRequest={strataFocusRequest}
              targetLineRequest={targetLineRequest}
              repoSwitchNonce={repoSwitchNonce}
              reconnectNonce={reconnectNonce}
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
          onDisconnectRepo={handleDisconnectRepo}
          onDeleteRepo={handleDeleteRepo}
          onIndexed={handleRepoIndexed}
          groups={repoGroups}
          activeGroupId={activeGroup?.id ?? null}
          onCreateGroup={handleCreateGroup}
          onDeleteGroup={handleDeleteGroup}
          onSelectGroup={handleSelectGroup}
          onExitGroup={handleExitGroup}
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
            timeline={activeTraceSnapshot?.timeline ?? agent.timeline}
            traceBytes={activeTraceSnapshot?.traceBytes ?? agent.traceBytes}
            provenance={activeTraceSnapshot?.provenance ?? nemoIR.provenance}
            onExportTrace={agent.exportTrace}
          />
        </React.Suspense>
      )}
    </div>
  );
};

export default App;
