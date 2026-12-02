import React, { useState, useEffect, useMemo, Suspense, lazy } from 'react';
import {
  X,
  ExternalLink,
  Loader2,
  FileCode2,
  Boxes,
  Search,
  FileText,
  Info,
  Copy,
  Check,
  Maximize2,
  Minimize2,
  ArrowLeft,
  ChevronUp,
  ChevronDown,
} from 'lucide-react';
import { AstCodeChunk, RepoGroup } from '../../types';
import { CodeDisplay } from '../viewer/CodeDisplay';
import { ASTMetadataInspector } from '../viewer/ASTMetadataInspector';
import { apiClient } from '../../services/apiClient';
import { resolveChunkRepoId } from '../../utils/repoGroups';
import {
  computeStrataLayout,
  StrataGraphData,
  STRATA_TIER_COLORS,
} from '../../services/strata/strataLayout';

const LazyStrataCanvas = lazy(() =>
  import('../strata/StrataCanvas').then((mod) => ({ default: mod.StrataCanvas }))
);

const STRATA_VIEW_LAYOUT_OPTIONS = {
  layoutMode: 'clustered' as const,
  curveSegments: 8,
  curveHeight: 6,
};

const isTestEnv =
  (typeof process !== 'undefined' &&
    (process.env?.NODE_ENV === 'test' || Boolean(process.env?.VITEST))) ||
  (typeof window !== 'undefined' && Boolean((window as any).__VITEST_ENVIRONMENT__));

const strataGraphCache = new Map<string, StrataGraphData>();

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
      return { shortLabel: chunk.astNodeType, longLabel: chunk.astNodeType };
  }
}

export interface EvidenceInspectorProps {
  mode: 'source' | 'strata';
  onChangeMode: (mode: 'source' | 'strata') => void;
  onClose: () => void;
  isExpanded: boolean;
  onToggleExpand: () => void;
  chunks: AstCodeChunk[];
  selectedChunkId: string | null;
  onSelectChunk: (chunkId: string) => void;
  onSelectCall?: (callIdentifier: string) => Promise<boolean | void> | boolean | void;
  onOpenConnectRepo?: () => void;
  onOpenFiles?: () => void;
  activeRepoId?: string | null;
  activeGroup?: RepoGroup | null;
  onAddChunk?: (chunk: AstCodeChunk) => void;
  citedChunks?: string[];
  focusRequest?: { chunkId: string; nonce: number } | null;
  targetLineRequest?: { chunkId: string; line: number; nonce: number } | null;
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
  onOpenConnectRepo,
  onOpenFiles,
  activeRepoId,
  activeGroup,
  onAddChunk,
  citedChunks,
  focusRequest,
  targetLineRequest,
}) => {
  const [isInspectorRefsOpen, setIsInspectorRefsOpen] = useState(false);
  const [isSearchActive, setIsSearchActive] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [matchCount, setMatchCount] = useState(0);
  const [currentMatchIndex, setCurrentMatchIndex] = useState(0);
  const [copied, setCopied] = useState(false);
  const [navHistory, setNavHistory] = useState<string[]>([]);
  const [isFullFileMode, setIsFullFileMode] = useState(false);
  const [fullFileContent, setFullFileContent] = useState<string | null>(null);
  const [isLoadingFullFile, setIsLoadingFullFile] = useState(false);

  // 3D Strata graph state
  const [strataGraphData, setStrataGraphData] = useState<StrataGraphData>(() =>
    computeStrataLayout({ nodes: [], edges: [] }, STRATA_VIEW_LAYOUT_OPTIONS)
  );
  const [strataOfflineError, setStrataOfflineError] = useState<boolean>(false);
  const [strataRetryTick, setStrataRetryTick] = useState<number>(0);
  const [inspectedNodeId, setInspectedNodeId] = useState<string | null>(null);
  const [activeCameraFocus, setActiveCameraFocus] = useState<{
    chunkId: string | null;
    nonce: number;
  }>({ chunkId: null, nonce: 0 });

  useEffect(() => {
    if (!activeRepoId) {
      setStrataGraphData(computeStrataLayout({ nodes: [], edges: [] }, STRATA_VIEW_LAYOUT_OPTIONS));
      setStrataOfflineError(false);
      return;
    }

    // Defer 3D Atlas fetch and clustered Bezier layout until 3D Strata or References are open.
    if (mode !== 'strata' && !isInspectorRefsOpen) {
      return;
    }

    if (strataRetryTick > 0) {
      strataGraphCache.delete(activeRepoId);
    } else if (!isTestEnv) {
      const cached = strataGraphCache.get(activeRepoId);
      if (cached) {
        setStrataGraphData(cached);
        setStrataOfflineError(false);
        return;
      }
    }

    let isMounted = true;
    setStrataOfflineError(false);
    apiClient
      .getRepoStrataGraph(activeRepoId)
      .then((rawGraph) => {
        if (isMounted && rawGraph && rawGraph.nodes) {
          const layouted = computeStrataLayout(rawGraph, STRATA_VIEW_LAYOUT_OPTIONS);
          if (!isTestEnv) {
            strataGraphCache.set(activeRepoId, layouted);
          }
          setStrataGraphData(layouted);
          setStrataOfflineError(false);
        }
      })
      .catch((err) => {
        console.warn('Failed to load strata graph from backend:', err);
        if (isMounted) {
          setStrataGraphData(
            computeStrataLayout({ nodes: [], edges: [] }, STRATA_VIEW_LAYOUT_OPTIONS)
          );
          setStrataOfflineError(true);
        }
      });

    return () => {
      isMounted = false;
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
    setIsLoadingFullFile(true);
    const targetRepoId = resolveChunkRepoId(selectedChunk, activeRepoId, activeGroup);
    apiClient
      .getRepoFileContent(targetRepoId, selectedChunk.filePath)
      .then((resp) => {
        if (!isMounted) return;
        setFullFileContent(resp?.content ?? null);
      })
      .catch(() => {
        if (isMounted) setFullFileContent(null);
      })
      .finally(() => {
        if (isMounted) setIsLoadingFullFile(false);
      });
    return () => {
      isMounted = false;
    };
  }, [isFullFileMode, activeRepoId, activeGroup, selectedChunk?.filePath, selectedChunk?.repoFullName]);

  const handleCopyCode = async () => {
    if (!selectedChunk) return;
    try {
      await navigator.clipboard.writeText(selectedChunk.code);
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
    const targetIds = new Set<string>();
    const targetIdents = new Set<string>();

    if (citedChunks && citedChunks.length > 0) {
      citedChunks.forEach((id) => {
        targetIds.add(id);
        targetIdents.add(id.includes(':') ? id.split(':')[1] : id);
      });
    } else if (chunks && chunks.length > 0) {
      chunks.forEach((c) => {
        targetIds.add(c.id);
        targetIdents.add(c.identifier);
      });
    }

    for (const node of strataGraphData.nodes) {
      if (targetIds.has(node.id) || targetIdents.has(node.identifier)) {
        set.add(node.id);
      }
    }
    targetIds.forEach((id) => set.add(id));
    return set;
  }, [citedChunks, chunks, strataGraphData]);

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
    if (!inspectedNodeId) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setInspectedNodeId(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [inspectedNodeId]);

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
    setNavHistory((prev) => {
      if (prev.length === 0) return prev;
      const targetId = prev[prev.length - 1];
      onSelectChunk(targetId);
      return prev.slice(0, -1);
    });
  };

  return (
    <div
      data-testid="evidence-inspector"
      className="@container h-full flex flex-col overflow-hidden bg-[#090d16]"
    >
      {/* Clean 2-Mode Inspector Header */}
      <div
        data-testid="inspector-header"
        className="h-11 px-3 border-b border-slate-800/80 flex items-center justify-between gap-2 shrink-0 select-none bg-[#090d16]"
      >
        {/* Left: Mode Switch + Back Trail */}
        <div className="flex items-center space-x-2 min-w-0">
          <div
            role="group"
            aria-label="Inspector mode"
            className="inline-flex items-center p-0.5 rounded-lg bg-[#070a12] border border-slate-800 shrink-0"
          >
            <button
              type="button"
              data-testid="view-mode-code-btn"
              aria-pressed={mode === 'source'}
              onClick={() => onChangeMode('source')}
              className={`h-6 px-2 rounded-md text-[11px] font-medium flex items-center space-x-1 transition-colors cursor-pointer ${
                mode === 'source'
                  ? 'bg-sky-950/90 text-sky-300 border border-sky-500/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              <FileCode2 className="w-3 h-3 shrink-0" />
              <span>Source</span>
            </button>
            <button
              type="button"
              data-testid="view-mode-strata-btn"
              aria-pressed={mode === 'strata'}
              onClick={() => onChangeMode('strata')}
              className={`h-6 px-2 rounded-md text-[11px] font-medium flex items-center space-x-1 transition-colors cursor-pointer ${
                mode === 'strata'
                  ? 'bg-sky-950/90 text-sky-300 border border-sky-500/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              <Boxes className="w-3 h-3 shrink-0" />
              <span>3D Strata</span>
            </button>
          </div>

          {mode === 'source' && navHistory.length > 0 && (
            <button
              type="button"
              data-testid="inspector-back-btn"
              onClick={handleNavBack}
              className="h-7 px-2 rounded-md bg-[#0c111d] hover:bg-[#121929] border border-slate-800 text-sky-300 text-xs font-mono flex items-center space-x-1 cursor-pointer transition-colors shrink-0"
              title="Back to previous definition"
            >
              <ArrowLeft className="w-3 h-3" />
              <span className="hidden @[440px]:inline">Back</span>
            </button>
          )}
        </div>

        {/* Right: Context Tools + Expand + Close */}
        <div className="flex items-center space-x-1 min-w-0">
          {mode === 'source' && selectedChunk && (
            <>
              {isSearchActive ? (
                <div className="flex items-center bg-[#070a12] border border-slate-700 rounded-md px-2 h-7 space-x-1">
                  <Search className="w-3 h-3 text-slate-400 shrink-0" />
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
                        setSearchTerm('');
                        setIsSearchActive(false);
                      }
                    }}
                    placeholder="Find..."
                    autoFocus
                    className="bg-transparent text-slate-100 text-xs focus:outline-none w-20 @[520px]:w-28 font-mono placeholder-slate-400"
                  />
                  {searchTerm.trim().length > 0 && (
                    <>
                      <span
                        data-testid="search-match-count"
                        className="px-1 rounded text-[10px] font-mono bg-slate-800 text-amber-300 whitespace-nowrap"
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
                            className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
                            aria-label="Previous match"
                          >
                            <ChevronUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            data-testid="search-next-match-btn"
                            onClick={handleNextMatch}
                            className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
                            aria-label="Next match"
                          >
                            <ChevronDown className="w-3 h-3" />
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
                    className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
                    aria-label="Close find"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  data-testid="open-code-search-btn"
                  onClick={() => setIsSearchActive(true)}
                  className="h-7 px-2 rounded-md text-slate-400 hover:text-white hover:bg-slate-800/80 border border-transparent hover:border-slate-700/80 text-xs flex items-center space-x-1 cursor-pointer transition-colors"
                  title="Find in code"
                  aria-label="Search in code"
                >
                  <Search className="w-3.5 h-3.5" />
                </button>
              )}

              <button
                type="button"
                data-testid="toggle-full-file-btn"
                aria-pressed={isFullFileMode}
                onClick={() => setIsFullFileMode((prev) => !prev)}
                className={`h-7 px-2 rounded-md text-xs flex items-center space-x-1 border cursor-pointer transition-colors ${
                  isFullFileMode
                    ? 'bg-sky-950/80 text-sky-300 border-sky-500/40'
                    : 'bg-[#0c111d] text-slate-300 hover:text-white border-slate-800 hover:border-slate-700'
                }`}
                title={isFullFileMode ? 'Show definition only' : 'Show full file'}
              >
                <FileText className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden @[520px]:inline whitespace-nowrap">
                  {isFullFileMode ? 'Snippet' : 'Full File'}
                </span>
              </button>

              <button
                type="button"
                data-testid="toggle-ast-inspector-btn"
                aria-expanded={isInspectorRefsOpen}
                onClick={() => setIsInspectorRefsOpen((prev) => !prev)}
                className={`h-7 px-2 rounded-md text-xs flex items-center space-x-1 border cursor-pointer transition-colors ${
                  isInspectorRefsOpen
                    ? 'bg-sky-950/80 text-sky-300 border-sky-500/40'
                    : 'bg-[#0c111d] text-slate-300 hover:text-white border-slate-800 hover:border-slate-700'
                }`}
                title="Inspect callers, calls, inheritance, and imports"
              >
                <Info className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden @[600px]:inline whitespace-nowrap">Calls</span>
                {selectedRelationshipCount > 0 && (
                  <span className="px-1 rounded bg-[#070a12] text-sky-300 font-mono text-[10px]">
                    {selectedRelationshipCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                data-testid="copy-code-btn"
                onClick={handleCopyCode}
                className={`h-7 px-2 rounded-md text-xs flex items-center space-x-1 border cursor-pointer transition-colors emil-press ${
                  copied
                    ? 'bg-emerald-950/70 border-emerald-500/50 text-emerald-300'
                    : 'bg-[#0c111d] text-slate-300 hover:text-white border-slate-800 hover:border-slate-700'
                }`}
                title={copied ? 'Copied!' : 'Copy code'}
                aria-label="Copy code"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </>
          )}

          {/* Pinned Expand & Close Controls */}
          <div className="flex items-center space-x-1 pl-1 border-l border-slate-800/80 shrink-0">
            <button
              type="button"
              data-testid="toggle-maximize-inspector-btn"
              onClick={onToggleExpand}
              className="hidden md:flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:text-white hover:bg-slate-800/80 border border-transparent hover:border-slate-700/80 cursor-pointer transition-colors"
              title={isExpanded ? 'Restore split canvas' : 'Expand to full canvas'}
              aria-label={isExpanded ? 'Restore split canvas' : 'Expand to full canvas'}
            >
              {isExpanded ? (
                <Minimize2 className="w-3.5 h-3.5" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              type="button"
              data-testid="close-inspector-btn"
              onClick={onClose}
              className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:text-white hover:bg-slate-800/80 border border-transparent hover:border-slate-700/80 cursor-pointer transition-colors"
              title="Close Inspector (Esc)"
              aria-label="Close Inspector"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Source Trail Bar (replaces fake VS Code tabs with clean breadcrumb + citation switcher) */}
      {mode === 'source' && selectedChunk && (
        <div
          data-testid="source-trail-bar"
          className="px-3 py-1.5 bg-[#070a12] border-b border-slate-800/80 flex items-center justify-between gap-2 text-xs shrink-0"
        >
          <div
            data-testid="chunk-file-path"
            className="font-mono text-slate-300 truncate min-w-0 flex items-center space-x-1.5"
            title={`${selectedChunk.filePath} › ${selectedChunk.identifier}`}
          >
            <span className="text-slate-400 truncate hidden @[440px]:inline">
              {selectedChunk.filePath}
            </span>
            <span className="text-slate-600 hidden @[440px]:inline">&rsaquo;</span>
            <span className="text-sky-300 font-semibold truncate">{selectedChunk.identifier}</span>
            <span
              data-testid="chunk-node-type"
              data-ast-node-type={selectedChunk.astNodeType}
              className="px-1.5 py-0.2 rounded bg-[#0c111d] border border-slate-800 text-slate-300 text-[10px] shrink-0"
            >
              {formatReadableKind(selectedChunk).shortLabel}
            </span>
            <span
              data-testid="chunk-line-range"
              className="text-[11px] text-slate-400 hidden @[540px]:inline shrink-0"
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
              className="h-6 px-2 rounded-md bg-[#0c111d] border border-slate-800 text-[11px] font-mono text-slate-300 focus:outline-none focus:border-sky-500 shrink-0 max-w-[175px]"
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
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden relative bg-[#070a12]">
        {mode === 'strata' ? (
          <div className="flex flex-col w-full h-full overflow-hidden bg-[#070a12]">
            <div className="px-3 py-1 bg-[#090d16] border-b border-slate-800/80 flex items-center justify-between gap-2 shrink-0 select-none">
              <div
                data-testid="strata-call-reference-label"
                className="text-sky-400 font-mono text-[11px] flex items-center gap-1.5 min-w-0 overflow-hidden"
              >
                <span className="w-2 h-2 rounded-full bg-sky-400 shrink-0" />
                <span className="font-semibold truncate">
                  Static Lexical Call References (Tree-sitter AST)
                </span>
              </div>
            </div>

            <div className="relative flex-1 min-h-0 w-full overflow-hidden bg-[#070a12]">
              {strataOfflineError ? (
                <div
                  data-testid="strata-backend-offline"
                  className="w-full h-full flex flex-col items-center justify-center bg-[#070a12] text-center p-6 font-mono space-y-3"
                >
                  <p className="text-sm font-semibold text-amber-300">
                    Local Backend Offline (3D Strata Unavailable)
                  </p>
                  <p className="text-xs text-slate-400 max-w-md font-sans">
                    Start FastAPI on <code className="font-mono text-sky-300">localhost:8000</code> to compute live 3D AST dependency graphs:
                  </p>
                  <pre className="px-3 py-1.5 rounded bg-slate-900 border border-slate-800 text-[11px] text-sky-300 select-all">
                    uvicorn app.main:app --app-dir backend --port 8000
                  </pre>
                  <button
                    type="button"
                    onClick={() => setStrataRetryTick((t) => t + 1)}
                    className="px-3.5 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-600 text-white text-xs font-sans font-medium cursor-pointer transition-colors"
                  >
                    Retry Connection
                  </button>
                </div>
              ) : (
                <Suspense
                  fallback={
                    <div className="w-full h-full flex items-center justify-center bg-[#070a12] text-slate-400 font-mono text-xs gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
                      <span>Loading 3D Strata Map...</span>
                    </div>
                  }
                >
                  <LazyStrataCanvas
                    graphData={strataGraphData}
                    highlightedChunkIds={highlightedChunkIds}
                    selectedChunkId={inspectedNodeId}
                    onSelectNode={(id) => handleSelectStrataNode(id, false)}
                    focusTargetId={resolvedFocusTargetId}
                    focusNonce={activeCameraFocus.nonce}
                  />
                </Suspense>
              )}

              {inspectedNode && (
                <div
                  data-testid="strata-node-inspector"
                  role="region"
                  aria-label="Strata Node Details"
                  className="absolute top-14 right-3 z-20 w-80 max-w-[calc(100%-24px)] max-h-[calc(100%-4.5rem)] overflow-y-auto rounded-xl bg-[#0c111d]/95 border border-sky-500/40 shadow-2xl p-3.5 text-xs font-mono text-slate-100 backdrop-blur-md select-text"
                >
                  <div className="flex items-start justify-between gap-2 mb-2 pb-2 border-b border-slate-800">
                    <div className="overflow-hidden">
                      <span
                        className="inline-block mb-1 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider"
                        style={{
                          backgroundColor:
                            inspectedNode.color || STRATA_TIER_COLORS[inspectedNode.tier],
                          color: '#070a12',
                        }}
                      >
                        Tier {inspectedNode.tier}: {inspectedNode.tierName}
                      </span>
                      <h3 className="font-bold text-sm text-sky-400 truncate font-mono">
                        {inspectedNode.identifier}
                      </h3>
                    </div>
                    <button
                      type="button"
                      data-testid="close-strata-inspector-btn"
                      onClick={() => setInspectedNodeId(null)}
                      aria-label="Close inspector"
                      className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="space-y-1.5 mb-3 text-[11px] text-slate-200">
                    <div className="flex justify-between items-center">
                      <span className="text-slate-400">File:</span>
                      <span className="truncate max-w-[190px] text-right font-mono">
                        {inspectedNode.filePath}
                      </span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-slate-400">Kind:</span>
                      <span className="text-teal-300 font-semibold font-mono">
                        {inspectedNode.astNodeType}
                      </span>
                    </div>
                  </div>

                  <div className="mb-2.5 pt-2 border-t border-slate-800">
                    <div className="flex items-center justify-between mb-1 text-[10px]">
                      <span className="uppercase tracking-wider text-emerald-400 font-semibold">
                        Called By
                      </span>
                      <span className="text-slate-400">{inspectedNodeCallers.length}</span>
                    </div>
                    {inspectedNodeCallers.length > 0 ? (
                      <div className="max-h-20 overflow-y-auto space-y-1">
                        {inspectedNodeCallers.map((caller) => (
                          <button
                            key={caller.id}
                            type="button"
                            onClick={() => handleSelectStrataNode(caller.id, true)}
                            className="w-full text-left flex items-center justify-between p-1 rounded bg-[#070a12] hover:bg-slate-800 border border-slate-800 text-[10px] cursor-pointer"
                          >
                            <span className="text-emerald-300 truncate">&larr; {caller.identifier}</span>
                            <span className="text-slate-400 text-[9px] ml-1">T{caller.tier}</span>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div className="text-[10px] text-slate-400 italic">No upstream callers</div>
                    )}
                  </div>

                  <div className="mb-3 pt-2 border-t border-slate-800">
                    <div className="flex items-center justify-between mb-1 text-[10px]">
                      <span className="uppercase tracking-wider text-sky-400 font-semibold">
                        Call References
                      </span>
                      <span className="text-slate-400">{inspectedNodeCallees.length}</span>
                    </div>
                    {inspectedNodeCallees.length > 0 ? (
                      <div className="max-h-20 overflow-y-auto space-y-1">
                        {inspectedNodeCallees.map((edge) => (
                          <button
                            key={edge.id}
                            type="button"
                            onClick={() => handleSelectStrataNode(edge.target, true)}
                            className="w-full text-left flex items-center justify-between p-1 rounded bg-[#070a12] hover:bg-slate-800 border border-slate-800 text-[10px] cursor-pointer"
                          >
                            <span className="text-sky-300 truncate">
                              &rarr; {edge.callName || edge.target}
                            </span>
                            <span className="text-slate-400 text-[9px] ml-1">T{edge.targetTier}</span>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div className="text-[10px] text-slate-400 italic">No outgoing calls</div>
                    )}
                  </div>

                  <button
                    type="button"
                    data-testid="open-in-code-viewer-btn"
                    onClick={handleOpenInSourceView}
                    className="w-full py-1.5 px-3 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors emil-press font-mono"
                  >
                    <FileCode2 className="w-3.5 h-3.5" />
                    <span>Open in Source View</span>
                    <ExternalLink className="w-3 h-3" />
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : (
          <>
            <CodeDisplay
              chunk={selectedChunk}
              onOpenConnectRepo={onOpenConnectRepo}
              searchTerm={searchTerm}
              onMatchCountChange={setMatchCount}
              currentMatchIndex={currentMatchIndex}
              hasActiveRepo={Boolean(activeRepoId)}
              onToggleExplorer={onOpenFiles}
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
              canGoBack={navHistory.length > 0}
              onGoBack={handleNavBack}
            />
          </>
        )}
      </div>
    </div>
  );
});
