import React, { useState, useEffect, useMemo } from 'react';
import {
  ArrowLeft,
  ArrowSquareOut,
  ArrowsInSimple,
  ArrowsOutSimple,
  CaretDown,
  CaretUp,
  Check,
  CircleNotch,
  Copy,
  FileCode,
  FileText,
  FolderSimple,
  GitBranch,
  MagnifyingGlass,
  NotePencil,
  PushPin,
  SidebarSimple,
  X,
} from '@phosphor-icons/react';
import { AstCodeChunk, FileSymbolNode, RepoGroup, RepositoryItem } from '../../types';
import type { UseResearchNotesReturn } from '../../hooks/useResearchNotes';
import { ResearchNotesPanel } from './ResearchNotesPanel';
import { CodeDisplay } from '../viewer/CodeDisplay';
import { ASTMetadataInspector } from '../viewer/ASTMetadataInspector';
import { RepoFileTree } from '../viewer/RepoFileTree';
import { apiClient, ApiHttpError, isBackendOfflineError } from '../../services/apiClient';
import { resolveChunkRepoId } from '../../utils/repoGroups';
import {
  computeStrataLayout,
  StrataGraphData,
  STRATA_TIER_COLORS,
} from '../../services/strata/strataLayout';
import { CallGraphIcon, StrataIcon } from '../icons/StudioIcons';
import { CodeMapPanel } from '../strata/CodeMapPanel';

const STRATA_VIEW_LAYOUT_OPTIONS = {
  layoutMode: 'clustered' as const,
  curveSegments: 8,
  curveHeight: 6,
};

const isTestEnv =
  (typeof process !== 'undefined' &&
    (process.env?.NODE_ENV === 'test' || Boolean(process.env?.VITEST))) ||
  (typeof window !== 'undefined' && Boolean((window as any).__VITEST_ENVIRONMENT__));

const MAX_STRATA_CACHE_ENTRIES = 8;
const strataGraphCache = new Map<string, StrataGraphData>();

function cacheStrataGraph(repoId: string, data: StrataGraphData): void {
  if (strataGraphCache.has(repoId)) {
    strataGraphCache.delete(repoId);
  }
  strataGraphCache.set(repoId, data);
  while (strataGraphCache.size > MAX_STRATA_CACHE_ENTRIES) {
    const oldestKey = strataGraphCache.keys().next().value;
    if (oldestKey === undefined) break;
    strataGraphCache.delete(oldestKey);
  }
}

export function invalidateStrataGraphCache(repoId?: string): void {
  if (repoId) {
    strataGraphCache.delete(repoId);
  } else {
    strataGraphCache.clear();
  }
}

function formatReadableKind(chunk: AstCodeChunk): { shortLabel: string; longLabel: string } {
  const isMethod = Boolean(chunk.identifier && chunk.identifier.includes('.'));
  switch (chunk.astNodeType) {
    case 'ClassDef':
      return { shortLabel: 'class', longLabel: 'Class' };
    case 'AsyncFunctionDef':
      return {
        shortLabel: isMethod ? 'async method' : 'async fn',
        longLabel: isMethod ? 'Async Method' : 'Async Function',
      };
    case 'FunctionDef':
      return {
        shortLabel: isMethod ? 'method' : 'fn',
        longLabel: isMethod ? 'Method' : 'Function',
      };
    case 'Module':
      return { shortLabel: 'module', longLabel: 'Module' };
    case 'Assign':
      return { shortLabel: 'var', longLabel: 'Variable' };
    case 'Block':
      return { shortLabel: 'block', longLabel: 'Code Block' };
    default:
      return { shortLabel: 'def', longLabel: 'Definition' };
  }
}

export interface EvidenceInspectorProps {
  mode: 'files' | 'source' | 'strata' | 'notes';
  onChangeMode: (mode: 'files' | 'source' | 'strata' | 'notes') => void;
  onClose: () => void;
  isExpanded: boolean;
  onToggleExpand: () => void;
  chunks: AstCodeChunk[];
  selectedChunkId: string | null;
  onSelectChunk: (chunkId: string) => void;
  onSelectCall?: (callIdentifier: string) => Promise<boolean | void> | boolean | void;
  onSelectTreeSymbol?: (symbol: FileSymbolNode, filePath: string) => void;
  onOpenConnectRepo?: () => void;
  onOpenFiles?: () => void;
  onOpenRepoGroups?: () => void;
  isExpandedFilesPinned?: boolean;
  onToggleExpandedFiles?: () => void;
  activeRepoId?: string | null;
  activeRepo?: RepositoryItem | null;
  activeGroup?: RepoGroup | null;
  onSelectGroupMember?: (repoId: string) => void;
  onAddChunk?: (chunk: AstCodeChunk) => void;
  citedChunks?: string[];
  focusRequest?: { chunkId: string; nonce: number } | null;
  targetLineRequest?: { chunkId: string; line: number; nonce: number } | null;
  repoSwitchNonce?: number;
  reconnectNonce?: number;
  researchNotes?: UseResearchNotesReturn;
}

export const EvidenceInspector: React.FC<EvidenceInspectorProps> = React.memo(({
  mode,
  onChangeMode,
  onClose,
  isExpanded,
  onToggleExpand,
  chunks,
  selectedChunkId,
  onSelectChunk,
  onSelectCall,
  onSelectTreeSymbol,
  onOpenConnectRepo,
  onOpenFiles,
  onOpenRepoGroups,
  isExpandedFilesPinned,
  onToggleExpandedFiles,
  activeRepoId,
  activeRepo,
  activeGroup,
  onSelectGroupMember,
  onAddChunk,
  citedChunks,
  focusRequest,
  targetLineRequest,
  repoSwitchNonce = 0,
  reconnectNonce = 0,
  researchNotes,
}) => {
  const [localExpandedFilesPinned, setLocalExpandedFilesPinned] = useState(true);
  const effectiveExpandedFilesPinned =
    isExpandedFilesPinned !== undefined ? isExpandedFilesPinned : localExpandedFilesPinned;
  const handleToggleExpandedFiles = () => {
    if (onToggleExpandedFiles) {
      onToggleExpandedFiles();
    } else {
      setLocalExpandedFilesPinned((prev) => !prev);
    }
  };
  const [isInspectorRefsOpen, setIsInspectorRefsOpen] = useState(false);
  const [isSearchActive, setIsSearchActive] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [matchCount, setMatchCount] = useState(0);
  const [currentMatchIndex, setCurrentMatchIndex] = useState(0);
  const [copied, setCopied] = useState(false);
  const [navHistory, setNavHistory] = useState<string[]>([]);
  const [isFullFileMode, setIsFullFileMode] = useState(false);
  const [fullFileContent, setFullFileContent] = useState<string | null>(null);
  const [fullFileError, setFullFileError] = useState<string | null>(null);
  const [isLoadingFullFile, setIsLoadingFullFile] = useState(false);

  const [strataGraphData, setStrataGraphData] = useState<StrataGraphData>(() =>
    computeStrataLayout({ nodes: [], edges: [] }, STRATA_VIEW_LAYOUT_OPTIONS)
  );
  const [isLoadingStrata, setIsLoadingStrata] = useState<boolean>(false);
  const [strataErrorKind, setStrataErrorKind] = useState<'offline' | 'http' | null>(null);
  const [strataErrorDetail, setStrataErrorDetail] = useState<string | null>(null);
  const [strataRetryTick, setStrataRetryTick] = useState<number>(0);
  const lastConsumedRetryTickRef = React.useRef<number>(0);
  const [inspectedNodeId, setInspectedNodeId] = useState<string | null>(null);
  const [traceSymbolId, setTraceSymbolId] = useState<string | null>(null);
  const [activeCameraFocus, setActiveCameraFocus] = useState<{
    chunkId: string | null;
    nonce: number;
  }>({ chunkId: null, nonce: 0 });

  useEffect(() => {
    if (repoSwitchNonce > 0) {
      setNavHistory([]);
      setInspectedNodeId(null);
      setTraceSymbolId(null);
      setIsFullFileMode(false);
      setFullFileContent(null);
      setFullFileError(null);
    }
  }, [repoSwitchNonce]);

  useEffect(() => {
    if (reconnectNonce > 0) {
      setStrataRetryTick((t) => t + 1);
    }
  }, [reconnectNonce]);

  useEffect(() => {
    if (!activeRepoId) {
      setStrataGraphData(computeStrataLayout({ nodes: [], edges: [] }, STRATA_VIEW_LAYOUT_OPTIONS));
      setIsLoadingStrata(false);
      setStrataErrorKind(null);
      setStrataErrorDetail(null);
      return;
    }

    if (mode !== 'strata' && mode !== 'notes' && !isInspectorRefsOpen) {
      return;
    }

    const isExplicitRetry = strataRetryTick > lastConsumedRetryTickRef.current;
    if (isExplicitRetry) {
      lastConsumedRetryTickRef.current = strataRetryTick;
      strataGraphCache.delete(activeRepoId);
    } else if (!isTestEnv) {
      const cached = strataGraphCache.get(activeRepoId);
      if (cached) {
        setStrataGraphData(cached);
        setIsLoadingStrata(false);
        setStrataErrorKind(null);
        setStrataErrorDetail(null);
        return;
      }
    }

    let isMounted = true;
    const ac = new AbortController();
    setIsLoadingStrata(true);
    setStrataErrorKind(null);
    setStrataErrorDetail(null);
    apiClient
      .getRepoStrataGraph(activeRepoId, { signal: ac.signal })
      .then((rawGraph) => {
        if (isMounted && rawGraph && rawGraph.nodes) {
          const layouted = computeStrataLayout(rawGraph, STRATA_VIEW_LAYOUT_OPTIONS);
          if (!isTestEnv) {
            cacheStrataGraph(activeRepoId, layouted);
          }
          setStrataGraphData(layouted);
          setStrataErrorKind(null);
          setStrataErrorDetail(null);
        }
      })
      .catch((err) => {
        if (ac.signal.aborted || err?.name === 'AbortError') return;
        console.warn('Failed to load strata graph from backend:', err);
        if (isMounted) {
          setStrataGraphData(
            computeStrataLayout({ nodes: [], edges: [] }, STRATA_VIEW_LAYOUT_OPTIONS)
          );
          if (err instanceof ApiHttpError) {
            setStrataErrorKind('http');
            setStrataErrorDetail(`HTTP ${err.status}: ${err.detail}`);
          } else if (isBackendOfflineError(err)) {
            setStrataErrorKind('offline');
            setStrataErrorDetail(null);
          } else {
            setStrataErrorKind('http');
            setStrataErrorDetail(err instanceof Error ? err.message : 'Unable to load Code Map');
          }
        }
      })
      .finally(() => {
        if (isMounted) setIsLoadingStrata(false);
      });

    return () => {
      isMounted = false;
      ac.abort();
    };
  }, [activeRepoId, strataRetryTick, mode, isInspectorRefsOpen]);

  const selectedChunk =
    chunks.find((c) => c.id === selectedChunkId) ?? (chunks.length > 0 ? chunks[0] : null);

  useEffect(() => {
    setCurrentMatchIndex(0);
  }, [searchTerm, selectedChunk?.id, isFullFileMode]);

  useEffect(() => {
    if (!isFullFileMode || !selectedChunk) {
      setFullFileContent(null);
      setIsLoadingFullFile(false);
      return;
    }
    let isMounted = true;
    const ac = new AbortController();
    setIsLoadingFullFile(true);
    setFullFileError(null);
    const targetRepoId = resolveChunkRepoId(selectedChunk, activeRepoId, activeGroup);
    apiClient
      .getRepoFileContent(targetRepoId, selectedChunk.filePath, {
        signal: ac.signal,
        throwOnError: true,
      })
      .then((resp) => {
        if (!isMounted) return;
        if (resp?.content !== undefined && resp?.content !== null) {
          setFullFileContent(resp.content);
        } else {
          setFullFileContent(null);
          setIsFullFileMode(false);
          setFullFileError(`Could not load full source for ${selectedChunk.filePath}.`);
        }
      })
      .catch((err) => {
        if (!isMounted || ac.signal.aborted || err?.name === 'AbortError') return;
        setFullFileContent(null);
        setIsFullFileMode(false);
        const detail =
          err instanceof ApiHttpError
            ? `Could not load full file (HTTP ${err.status}): ${err.detail}`
            : isBackendOfflineError(err)
            ? 'Local backend is offline — unable to load full file.'
            : `Could not load full source for ${selectedChunk.filePath}.`;
        setFullFileError(detail);
      })
      .finally(() => {
        if (isMounted) setIsLoadingFullFile(false);
      });
    return () => {
      isMounted = false;
      ac.abort();
    };
  }, [isFullFileMode, activeRepoId, activeGroup, selectedChunk?.filePath, selectedChunk?.repoFullName]);

  useEffect(() => {
    setFullFileError(null);
  }, [selectedChunk?.id]);

  const handleCopyCode = async () => {
    if (!selectedChunk) return;
    const textToCopy =
      isFullFileMode && fullFileContent !== null ? fullFileContent : selectedChunk.code;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleNextMatch = () => {
    if (matchCount <= 0) return;
    setCurrentMatchIndex((prev) => (prev + 1) % matchCount);
  };

  const handlePrevMatch = () => {
    if (matchCount <= 0) return;
    setCurrentMatchIndex((prev) => (prev - 1 + matchCount) % matchCount);
  };

  const highlightedChunkIds = useMemo(() => {
    const set = new Set<string>();
    if (!citedChunks || citedChunks.length === 0) {
      return set;
    }
    const targetIds = new Set<string>();
    const targetIdents = new Set<string>();

    citedChunks.forEach((id) => {
      targetIds.add(id);
      targetIdents.add(id.includes(':') ? id.split(':')[1] : id);
    });

    for (const node of strataGraphData.nodes) {
      if (targetIds.has(node.id) || targetIdents.has(node.identifier)) {
        set.add(node.id);
      }
    }
    targetIds.forEach((id) => set.add(id));
    return set;
  }, [citedChunks, strataGraphData]);

  const resolvedFocusTargetId = useMemo(() => {
    const rawTarget =
      activeCameraFocus.chunkId ?? focusRequest?.chunkId ?? inspectedNodeId ?? selectedChunk?.id;
    if (!rawTarget || !strataGraphData?.nodes?.length) return null;

    const matchingChunk = chunks.find((c) => c.id === rawTarget);
    const targetIdent =
      matchingChunk?.identifier ?? (rawTarget.includes(':') ? rawTarget.split(':')[1] : rawTarget);
    const targetFile = matchingChunk?.filePath;

    const match =
      strataGraphData.nodes.find((n) => n.id === rawTarget) ||
      (targetFile &&
        strataGraphData.nodes.find((n) => n.identifier === targetIdent && n.filePath === targetFile)) ||
      strataGraphData.nodes.find((n) => n.identifier === targetIdent);

    return match?.id ?? null;
  }, [activeCameraFocus.chunkId, focusRequest, inspectedNodeId, selectedChunk?.id, chunks, strataGraphData]);

  useEffect(() => {
    if (!focusRequest || !strataGraphData?.nodes?.length) return;
    const rawTarget = focusRequest.chunkId;
    const matchingChunk = chunks.find((c) => c.id === rawTarget);
    const targetIdent =
      matchingChunk?.identifier ?? (rawTarget.includes(':') ? rawTarget.split(':')[1] : rawTarget);
    const targetFile = matchingChunk?.filePath;

    const match =
      strataGraphData.nodes.find((n) => n.id === rawTarget) ||
      (targetFile &&
        strataGraphData.nodes.find((n) => n.identifier === targetIdent && n.filePath === targetFile)) ||
      strataGraphData.nodes.find((n) => n.identifier === targetIdent);

    if (match) {
      setInspectedNodeId(match.id);
      setActiveCameraFocus((prev) => ({ chunkId: match.id, nonce: prev.nonce + 1 }));
    }
  }, [focusRequest, chunks, strataGraphData]);

  const handleSelectStrataNode = (chunkId: string, glideCamera = false) => {
    setInspectedNodeId(chunkId);
    onSelectChunk(chunkId);
    if (glideCamera) {
      setActiveCameraFocus((prev) => ({ chunkId, nonce: prev.nonce + 1 }));
    }
  };

  useEffect(() => {
    const hasStrataOverlay = mode === 'strata' && Boolean(inspectedNodeId || traceSymbolId);
    const hasSourceOverlay = mode === 'source' && (isSearchActive || isInspectorRefsOpen);
    if (!hasStrataOverlay && !hasSourceOverlay) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Never steal Escape from an open modal dialog
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      e.stopPropagation();
      if (mode === 'source') {
        if (isSearchActive) {
          setSearchTerm('');
          setIsSearchActive(false);
          return;
        }
        if (isInspectorRefsOpen) {
          setIsInspectorRefsOpen(false);
          return;
        }
      }
      if (traceSymbolId) {
        setTraceSymbolId(null);
      } else {
        setInspectedNodeId(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [mode, inspectedNodeId, traceSymbolId, isSearchActive, isInspectorRefsOpen]);

  const inspectedNode = useMemo(() => {
    if (!inspectedNodeId || !strataGraphData) return null;
    return (
      strataGraphData.nodes.find(
        (n) => n.id === inspectedNodeId || n.identifier === inspectedNodeId
      ) ?? null
    );
  }, [inspectedNodeId, strataGraphData]);

  const inspectedNodeCallers = useMemo(() => {
    if (!inspectedNode || !strataGraphData) return [];
    const nodeById = new Map(strataGraphData.nodes.map((n) => [n.id, n]));
    const seen = new Set<string>();
    const callers: Array<{ id: string; identifier: string; tier: number }> = [];
    for (const edge of strataGraphData.edges) {
      if (
        (edge.target === inspectedNode.id || edge.target === inspectedNode.identifier) &&
        !seen.has(edge.source)
      ) {
        seen.add(edge.source);
        const src = nodeById.get(edge.source);
        callers.push({
          id: edge.source,
          identifier: src?.identifier ?? edge.source,
          tier: edge.sourceTier,
        });
      }
    }
    return callers;
  }, [inspectedNode, strataGraphData]);

  const inspectedNodeCallees = useMemo(() => {
    if (!inspectedNode || !strataGraphData) return [];
    return strataGraphData.edges.filter(
      (e) => e.source === inspectedNode.id || e.source === inspectedNode.identifier
    );
  }, [inspectedNode, strataGraphData]);

  const inspectedFileItems = useMemo(() => {
    if (!inspectedNode || !strataGraphData) return [];
    const targetPath = (inspectedNode.filePath || '').replace(/\\/g, '/');
    return strataGraphData.nodes
      .filter((n) => (n.filePath || '').replace(/\\/g, '/') === targetPath)
      .sort(
        (a, b) =>
          (b.degree ?? 0) - (a.degree ?? 0) ||
          (a.astNodeType === 'ClassDef' ? 0 : 1) - (b.astNodeType === 'ClassDef' ? 0 : 1) ||
          (a.startLine ?? 0) - (b.startLine ?? 0)
      );
  }, [inspectedNode, strataGraphData]);

  const handleOpenInSourceView = async () => {
    if (!inspectedNode) return;
    onChangeMode('source');
    onSelectChunk(inspectedNode.id);

    const localChunk = chunks.find(
      (c) => c.id === inspectedNode.id || c.identifier === inspectedNode.identifier
    );
    if (!localChunk && onAddChunk) {
      try {
        const fetched = await apiClient.getChunkById(inspectedNode.id);
        if (fetched) {
          onAddChunk(fetched);
          return;
        }
      } catch {
        try {
          const resp = await apiClient.lookupEntity(inspectedNode.identifier);
          if (resp?.chunks && resp.chunks.length > 0) {
            onAddChunk(resp.chunks[0]);
          }
        } catch {
          // ignore
        }
      }
    }
  };

  const handleSelectCall = async (callIdentifier: string): Promise<boolean | void> => {
    const prevId = selectedChunk?.id;
    if (onSelectCall) {
      const res = await onSelectCall(callIdentifier);
      if (res !== false && prevId) {
        setNavHistory((prev) =>
          prev[prev.length - 1] === prevId ? prev : [...prev.slice(-19), prevId]
        );
      }
      return res;
    }
    const cleanName = callIdentifier.replace(/^self\./, '');
    const match = chunks.find(
      (c) =>
        c.identifier === callIdentifier ||
        c.identifier === cleanName ||
        c.identifier.endsWith(`.${cleanName}`) ||
        cleanName.endsWith(`.${c.identifier}`) ||
        (callIdentifier.startsWith('self.') && c.identifier.endsWith(`.${cleanName}`))
    );
    if (match) {
      if (prevId && prevId !== match.id) {
        setNavHistory((prev) =>
          prev[prev.length - 1] === prevId ? prev : [...prev.slice(-19), prevId]
        );
      }
      onSelectChunk(match.id);
      return true;
    }
    return false;
  };

  const localCallIdentifiers = useMemo(() => {
    const ids = new Set<string>();
    for (const c of chunks) {
      ids.add(c.identifier);
      const base = c.identifier.split('.').pop();
      if (base) ids.add(base);
    }
    for (const n of strataGraphData.nodes) {
      ids.add(n.identifier);
      const base = n.identifier.split('.').pop();
      if (base) ids.add(base);
    }
    return ids;
  }, [chunks, strataGraphData.nodes]);

  const { selectedChunkCallers, selectedChunkSubclasses } = useMemo(() => {
    if (!selectedChunk || !strataGraphData) {
      return { selectedChunkCallers: [], selectedChunkSubclasses: [] };
    }
    const nodeById = new Map(strataGraphData.nodes.map((n) => [n.id, n]));
    const targetIds = new Set<string>([selectedChunk.id]);
    for (const n of strataGraphData.nodes) {
      if (n.identifier === selectedChunk.identifier && n.filePath === selectedChunk.filePath) {
        targetIds.add(n.id);
      }
    }
    const seenCallers = new Set<string>();
    const seenSubs = new Set<string>();
    const callers: Array<{ id: string; identifier: string; filePath?: string; startLine?: number }> =
      [];
    const subclasses: Array<{
      id: string;
      identifier: string;
      filePath?: string;
      startLine?: number;
    }> = [];

    for (const edge of strataGraphData.edges) {
      if (!targetIds.has(edge.target) || targetIds.has(edge.source)) continue;
      const srcNode = nodeById.get(edge.source);
      if (!srcNode) continue;
      if (edge.edgeType === 'inherits') {
        if (!seenSubs.has(edge.source)) {
          seenSubs.add(edge.source);
          subclasses.push({
            id: srcNode.id,
            identifier: srcNode.identifier,
            filePath: srcNode.filePath,
            startLine: srcNode.startLine,
          });
        }
      } else if (!seenCallers.has(edge.source)) {
        seenCallers.add(edge.source);
        callers.push({
          id: srcNode.id,
          identifier: srcNode.identifier,
          filePath: srcNode.filePath,
          startLine: srcNode.startLine,
        });
      }
    }
    return { selectedChunkCallers: callers, selectedChunkSubclasses: subclasses };
  }, [selectedChunk, strataGraphData]);

  const selectedClassMethods = useMemo(() => {
    if (!selectedChunk || selectedChunk.astNodeType !== 'ClassDef') return [];
    const prefix = `${selectedChunk.identifier}.`;
    const byId = new Map<
      string,
      { id: string; identifier: string; astNodeType: string; startLine: number }
    >();
    for (const n of strataGraphData.nodes) {
      if (n.filePath === selectedChunk.filePath && n.identifier.startsWith(prefix)) {
        byId.set(n.id, {
          id: n.id,
          identifier: n.identifier,
          astNodeType: n.astNodeType,
          startLine: n.startLine ?? 1,
        });
      }
    }
    for (const c of chunks) {
      if (c.filePath === selectedChunk.filePath && c.identifier.startsWith(prefix) && !byId.has(c.id)) {
        byId.set(c.id, {
          id: c.id,
          identifier: c.identifier,
          astNodeType: c.astNodeType,
          startLine: c.startLine,
        });
      }
    }
    return Array.from(byId.values()).sort((a, b) => a.startLine - b.startLine);
  }, [selectedChunk, strataGraphData.nodes, chunks]);

  const selectedRelationshipCount = useMemo(() => {
    if (!selectedChunk) return 0;
    return (
      (selectedChunk.calls?.length ?? 0) +
      (selectedChunk.bases?.length ?? 0) +
      selectedChunkCallers.length +
      selectedChunkSubclasses.length
    );
  }, [selectedChunk, selectedChunkCallers.length, selectedChunkSubclasses.length]);

  const handleSelectCaller = async (callerId: string, identifier: string) => {
    const prevId = selectedChunk?.id;
    if (prevId && prevId !== callerId) {
      setNavHistory((prev) =>
        prev[prev.length - 1] === prevId ? prev : [...prev.slice(-19), prevId]
      );
    }
    const local = chunks.find((c) => c.id === callerId || c.identifier === identifier);
    if (local) {
      onSelectChunk(local.id);
      return;
    }
    if (onAddChunk) {
      try {
        const fetched = await apiClient.getChunkById(callerId);
        if (fetched) {
          onAddChunk(fetched);
          return;
        }
      } catch {
        // ignore
      }
      try {
        const resp = await apiClient.lookupEntity(identifier);
        if (resp?.chunks && resp.chunks.length > 0) {
          onAddChunk(resp.chunks[0]);
          return;
        }
      } catch {
        // ignore
      }
    }
    onSelectChunk(callerId);
  };

  const handleNavBack = () => {
    if (navHistory.length === 0) return;
    const targetId = navHistory[navHistory.length - 1];
    setNavHistory((prev) => prev.slice(0, -1));
    onSelectChunk(targetId);
  };

  const handleDefaultTreeSymbolSelect = (symbol: FileSymbolNode, filePath: string) => {
    if (onSelectTreeSymbol) {
      onSelectTreeSymbol(symbol, filePath);
      return;
    }
    onSelectChunk(symbol.id);
    onChangeMode('source');
  };

  const handleCodeMapSelectNode = React.useCallback(
    (id: string) => {
      handleSelectStrataNode(id, false);
    },
    [handleSelectStrataNode]
  );

  const handleCodeMapClearSelection = React.useCallback(() => {
    setInspectedNodeId(null);
    setTraceSymbolId(null);
  }, []);

  const handleOpenTreeFile = async (filePath: string, fileName: string) => {
    const targetRepo = activeRepoId;
    if (!targetRepo) return;
    // If a chunk for this file is already loaded, select it and expand to full file immediately
    const existing = chunks.find(
      (c) =>
        c.filePath === filePath ||
        c.filePath.replace(/\\/g, '/').endsWith(`/${filePath.replace(/\\/g, '/')}`)
    );
    if (existing) {
      onSelectChunk(existing.id);
      setIsFullFileMode(true);
      onChangeMode('source');
      return;
    }
    const resp = await apiClient.getRepoFileContent(targetRepo, filePath);
    if (!resp) return;
    const totalLines = Math.max(1, resp.total_lines || resp.content.split(/\r?\n/).length);
    const syntheticChunk: AstCodeChunk = {
      id: `file:${targetRepo}:${filePath}`,
      filePath,
      fileName,
      astNodeType: 'Block',
      identifier: fileName,
      startLine: 1,
      endLine: totalLines,
      code: resp.content,
      relevanceScore: 1,
      repoFullName: targetRepo,
    };
    onAddChunk?.(syntheticChunk);
    setFullFileContent(resp.content);
    setIsFullFileMode(true);
    onChangeMode('source');
  };

  const formatGroupMemberLabel = (memberId: string): string => {
    if (memberId.includes('__')) {
      return memberId.replace(/__/g, '/');
    }
    return memberId;
  };

  const renderFilesBrowser = (allowSidebarClose: boolean) => (
    <div className="h-full flex flex-col min-h-0">
      {activeGroup && activeGroup.repoIds.length > 1 && onSelectGroupMember && (
        <div
          data-testid="group-member-switcher"
          className="px-2.5 py-2 bg-chrome border-b border-subtle space-y-1.5 shrink-0"
        >
          <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-ink-muted">
            <span className="truncate">Group: {activeGroup.name}</span>
            {onOpenRepoGroups && (
              <button
                type="button"
                onClick={onOpenRepoGroups}
                className="text-accent hover:text-accent-strong cursor-pointer shrink-0"
              >
                Edit
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1">
            {activeGroup.repoIds.map((memberId) => {
              const isMemberSelected = activeRepoId === memberId;
              return (
                <button
                  key={memberId}
                  type="button"
                  data-testid={`group-member-btn-${memberId}`}
                  onClick={() => onSelectGroupMember(memberId)}
                  className={`px-2 py-0.5 rounded text-[10.5px] font-mono transition-colors cursor-pointer ${
                    isMemberSelected
                      ? 'bg-accent-tint text-accent border border-accent-border'
                      : 'bg-panel text-ink-muted hover:text-ink border border-subtle'
                  }`}
                >
                  {formatGroupMemberLabel(memberId)}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <div className="flex-1 min-h-0">
        <RepoFileTree
          repoId={activeRepoId ?? null}
          activeChunkId={selectedChunkId}
          reconnectNonce={reconnectNonce}
          onSelectSymbol={handleDefaultTreeSymbolSelect}
          onOpenFile={handleOpenTreeFile}
          onClose={allowSidebarClose ? handleToggleExpandedFiles : undefined}
        />
      </div>
    </div>
  );

  return (
    <div
      data-testid="evidence-inspector"
      className="@container h-full flex flex-col overflow-hidden bg-chrome"
    >
      {/* Unified 3-Tab Code Panel Header */}
      <div
        data-testid="inspector-header"
        className="min-h-11 px-3 py-1.5 border-b border-subtle flex flex-wrap items-center justify-between gap-2 shrink-0 select-none bg-chrome"
      >
        {/* Left: Mode Switch + Expanded Files Sidebar Toggle + Back Trail */}
        <div className="flex items-center gap-2 min-w-0">
          {isExpanded && mode === 'source' && (
            <button
              type="button"
              data-testid="toggle-expanded-files-btn"
              aria-pressed={effectiveExpandedFilesPinned}
              onClick={handleToggleExpandedFiles}
              className={`hidden md:flex h-7 w-7 rounded-md items-center justify-center border transition-colors cursor-pointer shrink-0 ${
                effectiveExpandedFilesPinned
                  ? 'bg-accent-tint text-accent border-accent-border'
                  : 'bg-panel text-ink-muted hover:text-ink border-subtle hover:border-strong'
              }`}
              title={
                effectiveExpandedFilesPinned
                  ? 'Hide Files sidebar (Ctrl+\\)'
                  : 'Show Files sidebar beside code (Ctrl+\\)'
              }
              aria-label="Toggle Files sidebar"
            >
              <SidebarSimple
                size={14}
                weight={effectiveExpandedFilesPinned ? 'duotone' : 'regular'}
              />
            </button>
          )}
          <div
            role="group"
            aria-label="Code panel mode"
            className="inline-flex items-center p-0.5 rounded-lg bg-canvas border border-subtle shrink-0"
          >
            <button
              type="button"
              data-testid="view-mode-files-btn"
              aria-pressed={mode === 'files'}
              onClick={() => onChangeMode('files')}
              className={`h-6 px-1.5 @[480px]:px-2 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                mode === 'files'
                  ? 'bg-accent-tint text-accent border border-accent-border'
                  : 'text-ink-muted hover:text-ink border border-transparent'
              }`}
            >
              <FolderSimple size={13} weight={mode === 'files' ? 'duotone' : 'regular'} className="shrink-0" />
              <span>Files</span>
            </button>
            <button
              type="button"
              data-testid="view-mode-code-btn"
              aria-pressed={mode === 'source'}
              onClick={() => onChangeMode('source')}
              className={`h-6 px-1.5 @[480px]:px-2 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                mode === 'source'
                  ? 'bg-accent-tint text-accent border border-accent-border'
                  : 'text-ink-muted hover:text-ink border border-transparent'
              }`}
            >
              <FileCode size={13} weight={mode === 'source' ? 'duotone' : 'regular'} className="shrink-0" />
              <span>Source</span>
            </button>
            <button
              type="button"
              data-testid="view-mode-strata-btn"
              aria-pressed={mode === 'strata'}
              onClick={() => onChangeMode('strata')}
              className={`h-6 px-1.5 @[480px]:px-2 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'strata'
                  ? 'bg-accent-tint text-accent border border-accent-border'
                  : 'text-ink-muted hover:text-ink border border-transparent'
              }`}
            >
              <StrataIcon size={13} active={mode === 'strata'} className="shrink-0" />
              <span className="hidden @[480px]:inline">Code Map</span>
              <span className="@[480px]:hidden">Map</span>
            </button>
            {researchNotes && (
              <button
                type="button"
                data-testid="view-mode-notes-btn"
                aria-pressed={mode === 'notes'}
                onClick={() => onChangeMode('notes')}
                className={`h-6 px-1.5 @[480px]:px-2 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                  mode === 'notes'
                    ? 'bg-accent-tint text-accent border border-accent-border'
                    : 'text-ink-muted hover:text-ink border border-transparent'
                }`}
                title="Context Pack — curate functions, traces & answers to export as AGENT_CONTEXT.md or an onboarding brief"
              >
                <NotePencil size={13} weight={mode === 'notes' ? 'duotone' : 'regular'} className="shrink-0" />
                <span className="hidden @[540px]:inline">Context Pack</span>
                <span className="@[540px]:hidden">Pack</span>
                {researchNotes.notes.length > 0 && (
                  <span
                    data-testid="notes-count-badge"
                    className="px-1 rounded bg-canvas text-accent font-mono text-[10px] tabular-nums"
                  >
                    {researchNotes.notes.length}
                  </span>
                )}
              </button>
            )}
          </div>

          {mode === 'source' && navHistory.length > 0 && (
            <button
              type="button"
              data-testid="inspector-back-btn"
              onClick={handleNavBack}
              className="h-7 px-2 rounded-md bg-panel hover:bg-elevated border border-subtle text-accent text-xs font-mono flex items-center gap-1 cursor-pointer transition-colors shrink-0"
              title="Back to previous definition"
            >
              <ArrowLeft size={13} weight="bold" />
              <span className="hidden @[440px]:inline">Back</span>
            </button>
          )}
        </div>

        {/* Right: Context Tools + Expand + Close */}
        <div className="flex items-center gap-1 min-w-0">
          {mode === 'source' && selectedChunk && (
            <>
              {isSearchActive ? (
                <div className="flex items-center bg-canvas border border-strong rounded-md px-1.5 h-7 gap-0.5 max-w-full">
                  <MagnifyingGlass size={13} weight="regular" className="text-ink-muted shrink-0 ml-0.5" />
                  <input
                    type="text"
                    data-testid="code-search-input"
                    aria-label="Find in source"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && matchCount > 0) {
                        e.preventDefault();
                        if (e.shiftKey) handlePrevMatch();
                        else handleNextMatch();
                      } else if (e.key === 'Escape') {
                        e.stopPropagation();
                        setSearchTerm('');
                        setIsSearchActive(false);
                      }
                    }}
                    placeholder="Find..."
                    autoFocus
                    className="bg-transparent text-ink text-xs focus:outline-none w-16 @[440px]:w-24 @[560px]:w-28 font-mono placeholder:text-ink-muted px-1"
                  />
                  {searchTerm.trim().length > 0 && (
                    <>
                      <span
                        data-testid="search-match-count"
                        className="px-1 rounded text-[10px] font-mono bg-elevated text-warn whitespace-nowrap tabular-nums"
                      >
                        {matchCount > 0
                          ? `${Math.min(currentMatchIndex + 1, matchCount)}/${matchCount}`
                          : '0'}
                      </span>
                      {matchCount > 1 && (
                        <>
                          <button
                            type="button"
                            data-testid="search-prev-match-btn"
                            onClick={handlePrevMatch}
                            className="w-6 h-6 rounded flex items-center justify-center text-ink-muted hover:text-ink hover:bg-elevated cursor-pointer"
                            aria-label="Previous match"
                          >
                            <CaretUp size={12} weight="bold" />
                          </button>
                          <button
                            type="button"
                            data-testid="search-next-match-btn"
                            onClick={handleNextMatch}
                            className="w-6 h-6 rounded flex items-center justify-center text-ink-muted hover:text-ink hover:bg-elevated cursor-pointer"
                            aria-label="Next match"
                          >
                            <CaretDown size={12} weight="bold" />
                          </button>
                        </>
                      )}
                    </>
                  )}
                  <button
                    type="button"
                    data-testid="clear-code-search-btn"
                    onClick={() => {
                      setSearchTerm('');
                      setIsSearchActive(false);
                    }}
                    className="w-6 h-6 rounded flex items-center justify-center text-ink-muted hover:text-ink hover:bg-elevated cursor-pointer"
                    aria-label="Close find"
                  >
                    <X size={12} weight="bold" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  data-testid="open-code-search-btn"
                  onClick={() => setIsSearchActive(true)}
                  className="h-7 w-7 rounded-md text-ink-muted hover:text-ink hover:bg-elevated border border-transparent hover:border-subtle text-xs flex items-center justify-center cursor-pointer transition-colors"
                  title="Find in source"
                  aria-label="Search in code"
                >
                  <MagnifyingGlass size={14} weight="regular" />
                </button>
              )}

              <div
                role="group"
                aria-label="Source display mode"
                className="inline-flex items-center h-7 rounded-md border border-subtle bg-panel p-0.5 text-xs"
              >
                <button
                  type="button"
                  data-testid="source-snippet-mode-btn"
                  aria-pressed={!isFullFileMode}
                  onClick={() => setIsFullFileMode(false)}
                  className={`h-6 px-2 rounded text-[11px] flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                    !isFullFileMode
                      ? 'bg-accent-tint text-accent font-medium'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                  title="Show matching definition snippet"
                >
                  <span className="hidden @[560px]:inline">Snippet</span>
                  <span className="@[560px]:hidden">Def</span>
                </button>
                <button
                  type="button"
                  data-testid="toggle-full-file-btn"
                  aria-pressed={isFullFileMode}
                  onClick={() => setIsFullFileMode((prev) => !prev)}
                  className={`h-6 px-2 rounded text-[11px] flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                    isFullFileMode
                      ? 'bg-accent-tint text-accent font-medium'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                  title={isFullFileMode ? 'Viewing full file (click to return to snippet)' : 'View full file'}
                >
                  <FileText size={13} weight={isFullFileMode ? 'duotone' : 'regular'} className="shrink-0" />
                  <span className="hidden @[520px]:inline">Full File</span>
                </button>
              </div>

              <button
                type="button"
                data-testid="toggle-ast-inspector-btn"
                aria-expanded={isInspectorRefsOpen}
                onClick={() => setIsInspectorRefsOpen((prev) => !prev)}
                className={`h-7 px-2 rounded-md text-xs flex items-center gap-1 border cursor-pointer transition-colors emil-press ${
                  isInspectorRefsOpen
                    ? 'bg-accent-tint text-accent border-accent-border'
                    : 'bg-panel text-ink-secondary hover:text-ink border-subtle hover:border-strong'
                }`}
                title="Inspect call graph, imports, similar code, and GitHub issues"
                aria-label={`Symbol details, calls, and references${selectedRelationshipCount > 0 ? ` (${selectedRelationshipCount})` : ''}`}
              >
                <CallGraphIcon size={14} active={isInspectorRefsOpen} className="shrink-0" />
                <span className="hidden @[560px]:inline whitespace-nowrap">Details</span>
                {selectedRelationshipCount > 0 && (
                  <span className="px-1 rounded bg-canvas text-accent font-mono text-[10px] tabular-nums">
                    {selectedRelationshipCount}
                  </span>
                )}
              </button>

              {activeRepo?.github_meta && selectedChunk && (() => {
                const ghRef =
                  activeRepo.github_meta.indexed_commit_sha ||
                  activeRepo.github_meta.default_branch ||
                  'main';
                const cleanFile = selectedChunk.filePath.replace(/^\/+/, '');
                const encodedPath = cleanFile
                  .split('/')
                  .map((seg) => encodeURIComponent(seg))
                  .join('/');
                const ghDeepUrl = `${activeRepo.github_meta.html_url.replace(/\/+$/, '')}/blob/${encodeURIComponent(ghRef)}/${encodedPath}#L${selectedChunk.startLine}-L${selectedChunk.endLine}`;
                return (
                  <a
                    href={ghDeepUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="open-on-github-link"
                    className="h-7 w-7 rounded-md bg-panel hover:bg-elevated text-ink-secondary hover:text-accent border border-subtle hover:border-accent-border text-xs flex items-center justify-center transition-colors"
                    title={`Open ${selectedChunk.filePath} L${selectedChunk.startLine}-${selectedChunk.endLine} on GitHub`}
                    aria-label="Open source lines on GitHub"
                  >
                    <ArrowSquareOut size={14} weight="bold" />
                  </a>
                );
              })()}

              {researchNotes && selectedChunk && (() => {
                const pinned = researchNotes.isPinned(selectedChunk.id);
                return (
                  <button
                    type="button"
                    data-testid="pin-source-note-btn"
                    aria-pressed={pinned}
                    onClick={() =>
                      researchNotes.togglePinNote({
                        sourceId: selectedChunk.id,
                        kind: 'symbol',
                        title: selectedChunk.identifier,
                        filePath: selectedChunk.filePath,
                        startLine: selectedChunk.startLine,
                        endLine: selectedChunk.endLine,
                        astNodeType: selectedChunk.astNodeType,
                        language: selectedChunk.language,
                        code: selectedChunk.code,
                        callers: selectedChunkCallers.map((c) => c.identifier),
                        callees: selectedChunk.calls ?? [],
                      })
                    }
                    className={`h-7 px-2 rounded-md text-xs flex items-center gap-1 border cursor-pointer transition-colors emil-press ${
                      pinned
                        ? 'bg-accent-tint border-accent-border text-accent'
                        : 'bg-panel text-ink-secondary hover:text-ink border-subtle hover:border-strong'
                    }`}
                    title={
                      pinned
                        ? 'Remove this definition from your exportable Context Pack'
                        : 'Add this definition (exact file:line, callers/callees & code) to your exportable Context Pack'
                    }
                    aria-label={pinned ? 'Remove from Context Pack' : 'Add to Context Pack'}
                  >
                    <PushPin size={13} weight={pinned ? 'fill' : 'regular'} className="shrink-0" />
                    <span className="hidden @[600px]:inline whitespace-nowrap">
                      {pinned ? 'In Pack' : 'Add to Pack'}
                    </span>
                  </button>
                );
              })()}

              <button
                type="button"
                data-testid="copy-code-btn"
                onClick={handleCopyCode}
                className={`h-7 w-7 rounded-md text-xs flex items-center justify-center border cursor-pointer transition-colors emil-press ${
                  copied
                    ? 'bg-ok-tint border-ok-border text-ok'
                    : 'bg-panel text-ink-secondary hover:text-ink border-subtle hover:border-strong'
                }`}
                title={copied ? 'Copied!' : 'Copy code'}
                aria-label="Copy code"
              >
                {copied ? <Check size={14} weight="bold" /> : <Copy size={14} weight="regular" />}
              </button>
            </>
          )}

          {/* Pinned Expand & Close Controls */}
          <div className="flex items-center gap-1 pl-1 border-l border-subtle shrink-0">
            <button
              type="button"
              data-testid="toggle-maximize-inspector-btn"
              onClick={onToggleExpand}
              className="hidden md:flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:text-ink hover:bg-elevated border border-transparent hover:border-subtle cursor-pointer transition-colors"
              title={isExpanded ? 'Restore split view (Esc)' : 'Expand to full canvas'}
              aria-label={isExpanded ? 'Restore split canvas' : 'Expand to full canvas'}
            >
              {isExpanded ? (
                <ArrowsInSimple size={14} weight="regular" />
              ) : (
                <ArrowsOutSimple size={14} weight="regular" />
              )}
            </button>
            <button
              type="button"
              data-testid="close-inspector-btn"
              onClick={onClose}
              className="flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:text-ink hover:bg-elevated border border-transparent hover:border-subtle cursor-pointer transition-colors"
              title="Close Code panel (Ctrl+E)"
              aria-label="Close Code panel"
            >
              <X size={15} weight="bold" />
            </button>
          </div>
        </div>
      </div>

      {/* Source Trail Bar */}
      {mode === 'source' && selectedChunk && (
        <div
          data-testid="source-trail-bar"
          className="px-3 py-1.5 bg-canvas border-b border-subtle flex items-center justify-between gap-2 text-xs shrink-0"
        >
          <div
            data-testid="chunk-file-path"
            className="font-mono text-ink-secondary truncate min-w-0 flex items-center gap-1.5"
            title={`${selectedChunk.filePath} › ${selectedChunk.identifier}`}
          >
            <span className="text-ink-muted truncate hidden @[440px]:inline">
              {selectedChunk.filePath}
            </span>
            <span className="text-ink-muted/70 hidden @[440px]:inline">&rsaquo;</span>
            <span className="text-accent font-semibold truncate">{selectedChunk.identifier}</span>
            <span
              data-testid="chunk-node-type"
              data-ast-node-type={selectedChunk.astNodeType}
              className="px-1.5 py-0.5 rounded bg-panel border border-subtle text-ink-secondary text-[10px] shrink-0"
            >
              {formatReadableKind(selectedChunk).shortLabel}
            </span>
            <span
              data-testid="chunk-line-range"
              className="text-[11px] text-ink-muted hidden @[540px]:inline shrink-0 tabular-nums"
            >
              L{selectedChunk.startLine}–{selectedChunk.endLine}
            </span>
          </div>

          {chunks.length > 0 && (
            <select
              aria-label="Switch retrieved definition"
              data-testid="definition-trail-select"
              value={selectedChunk.id}
              onChange={(e) => onSelectChunk(e.target.value)}
              className="h-6 px-2 rounded-md bg-panel border border-subtle text-[11px] font-mono text-ink-secondary focus:outline-none focus:border-accent shrink-0 max-w-[175px]"
            >
              {chunks.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.fileName}: {c.identifier}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {/* Body */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden relative bg-canvas">
        {mode === 'notes' && researchNotes ? (
          <ResearchNotesPanel
            repo={activeRepo}
            notes={researchNotes.notes}
            strataGraph={strataGraphData}
            onRemoveNote={researchNotes.removeNote}
            onUpdateComment={researchNotes.updateNoteComment}
            onClearNotes={researchNotes.clearRepoNotes}
            onOpenSymbol={(chunkId) => {
              onChangeMode('source');
              onSelectChunk(chunkId);
            }}
            onOpenTrace={(symbolId) => {
              onChangeMode('strata');
              setInspectedNodeId(symbolId);
              setTraceSymbolId(symbolId);
            }}
          />
        ) : mode === 'files' ? (
          <div data-testid="files-rail-container" className="flex-1 min-h-0 flex flex-col">
            {renderFilesBrowser(false)}
          </div>
        ) : mode === 'strata' ? (
          <div className="flex flex-col w-full h-full overflow-hidden bg-canvas">
            {activeGroup && activeGroup.repoIds.length > 1 && onSelectGroupMember && (
              <div className="px-3 py-1 bg-chrome border-b border-subtle flex flex-wrap items-center justify-between gap-2 shrink-0 select-none">
                <span className="text-[10px] font-mono text-ink-muted uppercase tracking-wider">
                  Group Repo
                </span>
                <div
                  data-testid="strata-group-member-switcher"
                  className="flex items-center gap-1 flex-wrap"
                >
                  {activeGroup.repoIds.map((memberId) => (
                    <button
                      key={memberId}
                      type="button"
                      data-testid={`strata-member-btn-${memberId}`}
                      onClick={() => onSelectGroupMember(memberId)}
                      className={`px-2 py-0.5 rounded text-[10px] font-mono transition-colors cursor-pointer ${
                        activeRepoId === memberId
                          ? 'bg-accent-tint text-accent border border-accent-border font-semibold'
                          : 'bg-panel text-ink-muted hover:text-ink border border-subtle'
                      }`}
                    >
                      {formatGroupMemberLabel(memberId)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="relative flex-1 min-h-0 w-full overflow-hidden bg-canvas">
              {!activeRepoId && onOpenConnectRepo && strataGraphData.nodes.length === 0 ? (
                <div
                  data-testid="strata-empty-no-repo"
                  className="w-full h-full flex flex-col items-center justify-center bg-canvas text-center p-6 space-y-3"
                >
                  <div className="w-12 h-12 rounded-2xl bg-panel border border-subtle flex items-center justify-center text-accent">
                    <StrataIcon size={24} active />
                  </div>
                  <p className="text-sm font-semibold text-ink">No repository connected</p>
                  <p className="text-xs text-ink-muted max-w-xs leading-relaxed">
                    Connect a local or GitHub repository to explore its 2D and 3D architecture and call-graph Code Map.
                  </p>
                  <button
                    type="button"
                    data-testid="strata-connect-repo-btn"
                    onClick={onOpenConnectRepo}
                    className="px-3.5 py-2 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-on-solid text-xs font-medium cursor-pointer transition-colors emil-press"
                  >
                    Connect Repository
                  </button>
                </div>
              ) : strataErrorKind === 'offline' ? (
                <div
                  data-testid="strata-backend-offline"
                  className="w-full h-full flex flex-col items-center justify-center bg-canvas text-center p-6 font-mono space-y-3"
                >
                  <p className="text-sm font-semibold text-warn">
                    Local Backend Offline (Code Map Unavailable)
                  </p>
                  <p className="text-xs text-ink-muted max-w-md font-sans">
                    Start FastAPI on <code className="font-mono text-accent">localhost:8000</code> to compute live Code Map dependency graphs:
                  </p>
                  <pre className="px-3 py-1.5 rounded bg-panel border border-subtle text-[11px] text-accent select-all">
                    uvicorn app.main:app --app-dir backend --port 8000
                  </pre>
                  <button
                    type="button"
                    onClick={() => setStrataRetryTick((t) => t + 1)}
                    className="px-3.5 py-1.5 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-on-solid text-xs font-sans font-medium cursor-pointer transition-colors emil-press"
                  >
                    Retry Connection
                  </button>
                </div>
              ) : strataErrorKind === 'http' ? (
                <div
                  data-testid="strata-http-error"
                  role="alert"
                  className="w-full h-full flex flex-col items-center justify-center bg-canvas text-center p-6 space-y-3"
                >
                  <p className="text-sm font-semibold text-danger">
                    Unable to load Code Map
                  </p>
                  <p className="text-xs text-ink-muted max-w-md font-mono">
                    {strataErrorDetail || 'The backend returned an error for this repository.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setStrataRetryTick((t) => t + 1)}
                    className="px-3.5 py-1.5 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-on-solid text-xs font-medium cursor-pointer transition-colors emil-press"
                  >
                    Retry
                  </button>
                </div>
              ) : isLoadingStrata && strataGraphData.nodes.length === 0 ? (
                <div
                  data-testid="strata-loading-state"
                  role="status"
                  className="w-full h-full flex items-center justify-center bg-canvas text-ink-muted font-mono text-xs gap-2"
                >
                  <CircleNotch size={16} weight="bold" className="animate-spin text-accent" />
                  <span>Loading Code Map...</span>
                </div>
              ) : (
                <CodeMapPanel
                  graphData={strataGraphData}
                  highlightedChunkIds={highlightedChunkIds}
                  selectedChunkId={inspectedNodeId}
                  onSelectNode={handleCodeMapSelectNode}
                  onClearSelection={handleCodeMapClearSelection}
                  traceSymbolId={traceSymbolId}
                  onTraceSymbol={setTraceSymbolId}
                  focusTargetId={resolvedFocusTargetId}
                  focusNonce={activeCameraFocus.nonce}
                />
              )}

              {inspectedNode && (
                <div
                  data-testid="strata-node-inspector"
                  data-flow-scroll-zone="true"
                  onWheel={(e) => e.stopPropagation()}
                  onPointerDown={(e) => e.stopPropagation()}
                  role="region"
                  aria-label="Code Map Item Details"
                  className="absolute top-24 right-3 z-20 w-80 max-w-[calc(100%-24px)] max-h-[calc(100%-6.75rem)] overflow-y-auto overscroll-contain rounded-xl bg-panel/95 border border-accent-border studio-shadow-popover p-3.5 text-xs font-mono text-ink backdrop-blur-md select-text emil-card-right"
                >
                  <div className="flex items-start justify-between gap-2 mb-2 pb-2 border-b border-subtle">
                    <div className="overflow-hidden">
                      <div className="flex flex-wrap items-center gap-1 mb-1">
                        <span
                          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-canvas border border-subtle text-[10px] font-bold uppercase tracking-wider text-ink"
                        >
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{
                              backgroundColor:
                                inspectedNode.color || STRATA_TIER_COLORS[inspectedNode.tier],
                            }}
                          />
                          <span>Layer {inspectedNode.tier}: {inspectedNode.tierName}</span>
                        </span>
                      </div>
                      <h3 className="font-bold text-sm text-accent truncate font-mono">
                        {inspectedNode.identifier}
                      </h3>
                    </div>
                    <button
                      type="button"
                      data-testid="close-strata-inspector-btn"
                      onClick={() => {
                        setInspectedNodeId(null);
                        setTraceSymbolId(null);
                      }}
                      aria-label="Close inspector"
                      className="w-6 h-6 rounded flex items-center justify-center text-ink-muted hover:text-ink hover:bg-elevated cursor-pointer"
                    >
                      <X size={13} weight="bold" />
                    </button>
                  </div>

                  <div className="space-y-1.5 mb-3 text-[11px] text-ink-secondary">
                    <div className="flex justify-between items-center">
                      <span className="text-ink-muted">File:</span>
                      <span className="truncate max-w-[190px] text-right font-mono">
                        {inspectedNode.filePath}
                      </span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-ink-muted">Type:</span>
                      <span className="text-teal-fg font-semibold font-mono">
                        {inspectedNode.astNodeType === 'ClassDef'
                          ? 'Class'
                          : inspectedNode.identifier.includes('.')
                          ? 'Method'
                          : 'Function'}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1.5 mb-3">
                    <button
                      type="button"
                      data-testid="open-in-code-viewer-btn"
                      onClick={handleOpenInSourceView}
                      className="w-full py-1.5 px-2.5 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-on-solid font-semibold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer transition-colors emil-press font-mono whitespace-nowrap"
                    >
                      <FileCode size={13} weight="duotone" />
                      <span>Open in Source View</span>
                      <ArrowSquareOut size={12} weight="bold" />
                    </button>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="trace-in-codemap-btn"
                        onClick={() =>
                          setTraceSymbolId((prev) => (prev === inspectedNode.id ? null : inspectedNode.id))
                        }
                        aria-pressed={traceSymbolId === inspectedNode.id}
                        className={`flex-1 py-1.5 px-2.5 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors emil-press font-mono whitespace-nowrap ${
                          traceSymbolId === inspectedNode.id
                            ? 'border-accent bg-accent-tint text-accent'
                            : 'border-strong bg-canvas hover:border-accent-border text-ink-secondary hover:text-accent'
                        }`}
                        title="Show focused 3-column caller & callee trace"
                      >
                        <GitBranch size={12} weight="bold" />
                        <span>Trace</span>
                      </button>
                      {researchNotes && (() => {
                        const isTracing = traceSymbolId === inspectedNode.id;
                        const pinKey = isTracing ? `trace:${inspectedNode.id}` : inspectedNode.id;
                        const pinned = researchNotes.isPinned(pinKey);
                        const handleToggleMapPin = async () => {
                          if (pinned) {
                            researchNotes.togglePinNote({
                              sourceId: pinKey,
                              kind: isTracing ? 'trace' : 'symbol',
                              title: inspectedNode.identifier,
                            });
                            return;
                          }
                          let hydratedChunk = chunks.find(
                            (c) => c.id === inspectedNode.id || c.identifier === inspectedNode.identifier
                          );
                          if (!isTracing && !hydratedChunk) {
                            try {
                              hydratedChunk = (await apiClient.getChunkById(inspectedNode.id)) ?? undefined;
                            } catch {
                              // Fall back cleanly to metadata-only pin if offline
                            }
                          }
                          researchNotes.togglePinNote({
                            sourceId: pinKey,
                            kind: isTracing ? 'trace' : 'symbol',
                            title: inspectedNode.identifier,
                            filePath: inspectedNode.filePath,
                            startLine: hydratedChunk?.startLine ?? inspectedNode.startLine,
                            endLine: hydratedChunk?.endLine ?? inspectedNode.endLine,
                            astNodeType: inspectedNode.astNodeType,
                            language: hydratedChunk?.language,
                            code: hydratedChunk?.code,
                            layerName: `Layer ${inspectedNode.tier}: ${inspectedNode.tierName}`,
                            callers: inspectedNodeCallers.map((c) => c.identifier),
                            callees: inspectedNodeCallees.map((e) => e.callName || e.target),
                          });
                        };
                        return (
                          <button
                            type="button"
                            data-testid="pin-map-note-btn"
                            aria-pressed={pinned}
                            onClick={() => void handleToggleMapPin()}
                            className={`flex-1 py-1.5 px-2.5 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors emil-press font-mono whitespace-nowrap ${
                              pinned
                                ? 'border-accent bg-accent-tint text-accent'
                                : 'border-strong bg-canvas hover:border-accent-border text-ink-secondary hover:text-accent'
                            }`}
                            title={
                              pinned
                                ? 'Remove from your exportable Context Pack'
                                : isTracing
                                ? 'Add this call-chain trace (upstream callers & downstream callees) to your exportable Context Pack'
                                : 'Add this definition (exact file:line, callers/callees & source code) to your exportable Context Pack'
                            }
                          >
                            <PushPin size={12} weight={pinned ? 'fill' : 'regular'} />
                            <span>{pinned ? 'In Pack' : isTracing ? 'Add Trace' : 'Add to Pack'}</span>
                          </button>
                        );
                      })()}
                    </div>
                  </div>

                  <div className="mb-2.5 pt-2 border-t border-subtle">
                    <div className="flex items-center justify-between mb-1 text-[10px]">
                      <span className="uppercase tracking-wider text-ok font-semibold">
                        Called By
                      </span>
                      <span className="text-ink-muted tabular-nums">{inspectedNodeCallers.length}</span>
                    </div>
                    {inspectedNodeCallers.length > 0 ? (
                      <div className="max-h-24 overflow-y-auto overscroll-contain space-y-1">
                        {inspectedNodeCallers.map((caller) => (
                          <button
                            key={caller.id}
                            type="button"
                            onClick={() => handleSelectStrataNode(caller.id, true)}
                            className="w-full text-left flex items-center justify-between p-1 rounded bg-canvas hover:bg-elevated border border-subtle text-[10px] cursor-pointer"
                          >
                            <span className="text-ok truncate">&larr; {caller.identifier}</span>
                            <span className="text-ink-muted text-[9px] ml-1">L{caller.tier}</span>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div className="text-[10px] text-ink-muted italic">No upstream callers</div>
                    )}
                  </div>

                  <div className="mb-2.5 pt-2 border-t border-subtle">
                    <div className="flex items-center justify-between mb-1 text-[10px]">
                      <span className="uppercase tracking-wider text-accent font-semibold">
                        Calls
                      </span>
                      <span className="text-ink-muted tabular-nums">{inspectedNodeCallees.length}</span>
                    </div>
                    {inspectedNodeCallees.length > 0 ? (
                      <div className="max-h-24 overflow-y-auto overscroll-contain space-y-1">
                        {inspectedNodeCallees.map((edge) => (
                          <button
                            key={edge.id}
                            type="button"
                            onClick={() => handleSelectStrataNode(edge.target, true)}
                            className="w-full text-left flex items-center justify-between p-1 rounded bg-canvas hover:bg-elevated border border-subtle text-[10px] cursor-pointer"
                          >
                            <span className="text-accent truncate">
                              &rarr; {edge.callName || edge.target}
                            </span>
                            <span className="text-ink-muted text-[9px] ml-1">L{edge.targetTier}</span>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div className="text-[10px] text-ink-muted italic">No outgoing calls</div>
                    )}
                  </div>

                  {inspectedFileItems.length > 1 && (() => {
                    const fileShortName = (inspectedNode.filePath || '').replace(/\\/g, '/').split('/').pop() || inspectedNode.filePath;
                    const hasClasses = inspectedFileItems.some((item) => item.astNodeType === 'ClassDef');
                    const hasFuncs = inspectedFileItems.some((item) => item.astNodeType !== 'ClassDef');
                    const listHeading =
                      hasClasses && hasFuncs
                        ? `Classes & Functions in ${fileShortName}`
                        : hasClasses
                        ? `Classes in ${fileShortName}`
                        : `Functions in ${fileShortName}`;
                    return (
                    <div
                      data-testid="strata-inspector-file-items"
                      className="pt-2 border-t border-subtle"
                    >
                      <div className="flex items-center justify-between gap-2 mb-1 text-[10px]">
                        <span className="text-ink-secondary font-semibold truncate">
                          {listHeading}
                        </span>
                        <span className="text-ink-muted tabular-nums shrink-0">{inspectedFileItems.length}</span>
                      </div>
                      <p className="text-[10px] font-sans text-ink-muted mb-1.5">
                        Click an item below to inspect what calls it and what it calls.
                      </p>
                      <div className="max-h-32 overflow-y-auto overscroll-contain space-y-1">
                        {inspectedFileItems.slice(0, 24).map((item) => {
                          const isCurrent = item.id === inspectedNode.id;
                          const isClass = item.astNodeType === 'ClassDef';
                          const kindLabel = isClass
                            ? 'Class'
                            : item.identifier.includes('.')
                            ? 'Method'
                            : 'Function';
                          return (
                            <button
                              key={item.id}
                              type="button"
                              data-testid={`inspector-file-item-${item.id}`}
                              onClick={() => handleSelectStrataNode(item.id, false)}
                              className={`w-full text-left flex items-center justify-between gap-1.5 px-1.5 py-1 rounded border text-[10px] cursor-pointer transition-colors ${
                                isCurrent
                                  ? 'bg-accent-tint border-accent-border text-accent font-semibold'
                                  : 'bg-canvas border-subtle text-ink-secondary hover:bg-elevated hover:text-ink'
                              }`}
                            >
                              <span className="truncate">{item.identifier}</span>
                              <span
                                className={`px-1 py-0.5 rounded text-[8px] uppercase shrink-0 ${
                                  isClass
                                    ? 'bg-accent-tint text-accent'
                                    : 'bg-panel text-ink-muted'
                                }`}
                              >
                                {kindLabel}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    );
                  })()}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex overflow-hidden">
            {isExpanded && effectiveExpandedFilesPinned && (
              <aside
                data-testid="files-rail-container"
                aria-label="Repository files sidebar"
                className="hidden md:flex w-64 shrink-0 h-full border-r border-subtle flex-col min-h-0 bg-chrome"
              >
                {renderFilesBrowser(true)}
              </aside>
            )}
            <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
              {fullFileError && (
                <div
                  data-testid="full-file-error-banner"
                  role="alert"
                  className="px-3 py-1.5 bg-warn-tint border-b border-warn-border text-[11px] text-warn flex items-center justify-between gap-2 shrink-0"
                >
                  <span className="truncate">{fullFileError}</span>
                  <button
                    type="button"
                    onClick={() => setFullFileError(null)}
                    aria-label="Dismiss full file error"
                    className="w-6 h-6 rounded flex items-center justify-center text-warn hover:bg-elevated/60 cursor-pointer shrink-0"
                  >
                    <X size={12} weight="bold" />
                  </button>
                </div>
              )}
              <CodeDisplay
                chunk={selectedChunk}
                onOpenConnectRepo={onOpenConnectRepo}
                searchTerm={searchTerm}
                onMatchCountChange={setMatchCount}
                currentMatchIndex={currentMatchIndex}
                hasActiveRepo={Boolean(activeRepoId)}
                onToggleExplorer={onOpenFiles ?? (() => onChangeMode('files'))}
                isFullFileMode={isFullFileMode}
                fullFileContent={fullFileContent}
                isLoadingFullFile={isLoadingFullFile}
                highlightLine={
                  targetLineRequest &&
                  selectedChunk &&
                  targetLineRequest.chunkId === selectedChunk.id
                    ? targetLineRequest.line
                    : null
                }
                highlightLineNonce={targetLineRequest?.nonce}
              />

              <ASTMetadataInspector
                chunk={selectedChunk}
                isOpen={isInspectorRefsOpen}
                onClose={() => setIsInspectorRefsOpen(false)}
                onSelectCall={handleSelectCall}
                callers={selectedChunkCallers}
                onSelectCaller={handleSelectCaller}
                classMethods={selectedClassMethods}
                subclasses={selectedChunkSubclasses}
                localCallIdentifiers={localCallIdentifiers}
                githubMeta={activeRepo?.github_meta}
                repoScopeId={activeGroup ? activeGroup.repoIds.join(',') : activeRepoId}
                onSelectSimilarChunk={(sim) => {
                  if (selectedChunk?.id && selectedChunk.id !== sim.id) {
                    setNavHistory((prev) =>
                      prev[prev.length - 1] === selectedChunk.id
                        ? prev
                        : [...prev.slice(-19), selectedChunk.id]
                    );
                  }
                  if (onAddChunk) {
                    onAddChunk(sim);
                  } else {
                    onSelectChunk(sim.id);
                  }
                }}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
});
