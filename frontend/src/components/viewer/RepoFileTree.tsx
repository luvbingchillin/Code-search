import React, { useState, useEffect, useMemo } from 'react';
import {
  CaretDown,
  CaretRight,
  CircleNotch,
  Code,
  Cube,
  FileCode,
  FolderOpen,
  FolderSimple,
  MagnifyingGlass,
  X,
} from '@phosphor-icons/react';
import { apiClient, ApiHttpError, isBackendOfflineError } from '../../services/apiClient';
import { FileSymbolNode, FileTreeNode, RepositoryTreeResponse } from '../../types';

interface RepoFileTreeProps {
  repoId: string | null;
  activeChunkId: string | null;
  reconnectNonce?: number;
  onSelectSymbol: (symbol: FileSymbolNode, filePath: string) => void;
  onOpenFile?: (filePath: string, fileName: string) => void;
  onClose?: () => void;
}

interface GroupedFileOutline {
  topLevelSymbols: FileSymbolNode[];
  classMap: Map<string, FileSymbolNode[]>;
}

function groupSymbolsByClass(symbols: FileSymbolNode[]): GroupedFileOutline {
  const classMap = new Map<string, FileSymbolNode[]>();
  for (const s of symbols) {
    if (s.astNodeType === 'ClassDef') {
      classMap.set(s.identifier, []);
    }
  }
  const topLevelSymbols: FileSymbolNode[] = [];
  for (const sym of symbols) {
    if (sym.astNodeType !== 'ClassDef' && sym.identifier.includes('.')) {
      const owner = sym.identifier.split('.', 1)[0];
      if (classMap.has(owner)) {
        classMap.get(owner)!.push(sym);
        continue;
      }
    }
    topLevelSymbols.push(sym);
  }
  return { topLevelSymbols, classMap };
}

export const RepoFileTree: React.FC<RepoFileTreeProps> = ({
  repoId,
  activeChunkId,
  reconnectNonce = 0,
  onSelectSymbol,
  onOpenFile,
  onClose,
}) => {
  const [treeData, setTreeData] = useState<RepositoryTreeResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [fetchErrorKind, setFetchErrorKind] = useState<'offline' | 'http' | null>(null);
  const [fetchErrorDetail, setFetchErrorDetail] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState<number>(0);
  const [filterQuery, setFilterQuery] = useState<string>('');
  const [expandedFiles, setExpandedFiles] = useState<Record<string, boolean>>({});

  // Clear file tree filter when switching repositories
  useEffect(() => {
    setFilterQuery('');
  }, [repoId]);

  useEffect(() => {
    if (!repoId) {
      setTreeData(null);
      setFetchErrorKind(null);
      setFetchErrorDetail(null);
      return;
    }

    let isMounted = true;
    setIsLoading(true);
    setFetchErrorKind(null);
    setFetchErrorDetail(null);

    apiClient
      .getRepoTree(repoId, { throwOnError: true })
      .then((data) => {
        if (!isMounted) return;
        if (!data || !Array.isArray(data.tree)) {
          setTreeData(null);
          setFetchErrorKind('offline');
          return;
        }
        setTreeData(data);
        if (data.tree.length > 0) {
          const initialExpanded: Record<string, boolean> = {};
          data.tree.slice(0, 3).forEach((node) => {
            initialExpanded[node.filePath] = true;
          });
          setExpandedFiles(initialExpanded);
        }
      })
      .catch((err) => {
        console.error('Failed to load repo tree:', err);
        if (!isMounted) return;
        setTreeData(null);
        if (err instanceof ApiHttpError) {
          setFetchErrorKind('http');
          setFetchErrorDetail(`HTTP ${err.status}: ${err.detail}`);
        } else if (isBackendOfflineError(err)) {
          setFetchErrorKind('offline');
        } else {
          setFetchErrorKind('http');
          setFetchErrorDetail(err?.message || 'Unable to load repository file tree.');
        }
      })
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [repoId, retryToken, reconnectNonce]);

  const toggleFile = (filePath: string) => {
    setExpandedFiles((prev) => ({
      ...prev,
      [filePath]: !prev[filePath],
    }));
  };

  const filteredTree = useMemo(() => {
    if (!treeData) return [];
    const query = filterQuery.trim().toLowerCase();
    if (!query) return treeData.tree;

    return treeData.tree
      .map((file) => {
        const matchesFileName = file.fileName.toLowerCase().includes(query);
        const matchedSymbols = file.symbols.filter(
          (s) =>
            s.identifier.toLowerCase().includes(query) ||
            s.astNodeType.toLowerCase().includes(query)
        );

        if (matchesFileName || matchedSymbols.length > 0) {
          return {
            ...file,
            symbols: matchesFileName ? file.symbols : matchedSymbols,
          };
        }
        return null;
      })
      .filter((f): f is FileTreeNode => f !== null);
  }, [treeData, filterQuery]);

  // Memoize nested class -> method hierarchy once per filteredTree update
  const groupedOutlines = useMemo(() => {
    const map = new Map<string, GroupedFileOutline>();
    for (const fileNode of filteredTree) {
      map.set(fileNode.filePath, groupSymbolsByClass(fileNode.symbols));
    }
    return map;
  }, [filteredTree]);

  useEffect(() => {
    if (filterQuery.trim()) {
      const allExpanded: Record<string, boolean> = {};
      filteredTree.forEach((f) => {
        allExpanded[f.filePath] = true;
      });
      setExpandedFiles(allExpanded);
    }
  }, [filterQuery, filteredTree]);

  return (
    <aside
      data-testid="repo-file-tree"
      className="w-full h-full border-r border-subtle bg-chrome flex flex-col shrink-0 select-none overflow-hidden text-xs font-mono"
    >
      {/* Files Rail Header */}
      <div className="h-10 px-3 border-b border-subtle flex items-center justify-between bg-panel shrink-0">
        <div className="flex items-center gap-2 text-ink font-semibold font-sans">
          <FolderSimple size={15} weight="duotone" className="text-accent" />
          <span>Files</span>
          {treeData && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-elevated text-ink-muted border border-subtle tabular-nums">
              {treeData.total_files} files
            </span>
          )}
        </div>
        {onClose && (
          <button
            type="button"
            data-testid="close-explorer-btn"
            onClick={onClose}
            aria-label="Close Files"
            className="w-7 h-7 flex items-center justify-center text-ink-muted hover:text-ink rounded hover:bg-elevated cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-accent transition-colors"
            title="Close Files (Ctrl+\)"
          >
            <X size={14} weight="bold" />
          </button>
        )}
      </div>

      {/* Filter Input */}
      <div className="p-2 border-b border-subtle bg-canvas shrink-0">
        <div className="relative flex items-center">
          <MagnifyingGlass
            size={13}
            weight="regular"
            className="text-ink-muted absolute left-2 pointer-events-none"
          />
          <input
            type="text"
            data-testid="file-tree-filter-input"
            aria-label="Filter files and definitions"
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
            placeholder="Filter files & definitions..."
            className="w-full bg-panel border border-subtle rounded pl-7 pr-7 py-1 text-[11px] text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent transition-colors"
          />
          {filterQuery && (
            <button
              type="button"
              onClick={() => setFilterQuery('')}
              aria-label="Clear filter"
              className="absolute right-0.5 w-6 h-6 rounded flex items-center justify-center text-ink-muted hover:text-ink hover:bg-elevated cursor-pointer transition-colors"
            >
              <X size={12} weight="bold" />
            </button>
          )}
        </div>
      </div>

      {/* Tree Content Area */}
      <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
        {isLoading ? (
          <div className="flex items-center justify-center py-10 text-ink-muted gap-2">
            <CircleNotch size={15} weight="bold" className="animate-spin text-accent" />
            <span>Scanning repository symbols...</span>
          </div>
        ) : !repoId ? (
          <div className="p-4 text-center text-ink-muted font-sans">
            <FolderOpen size={24} weight="duotone" className="mx-auto mb-2 opacity-70 text-accent" />
            <p className="text-[11px]">Connect a repository to browse source files &amp; code symbols.</p>
          </div>
        ) : fetchErrorKind || !treeData ? (
          <div className="p-4 text-center text-ink-muted font-sans space-y-2">
            {fetchErrorKind === 'http' ? (
              <>
                <p className="text-[11px] text-danger">Unable to load repository file tree.</p>
                {fetchErrorDetail && (
                  <p className="text-[11px] text-ink-muted break-words">{fetchErrorDetail}</p>
                )}
              </>
            ) : (
              <>
                <p className="text-[11px] text-warn">
                  Local backend ({apiClient.getBaseUrl().replace(/^https?:\/\//, '')}) is offline.
                </p>
                <p className="text-[11px] text-ink-muted">Start the API server to browse full file trees.</p>
              </>
            )}
            <button
              type="button"
              onClick={() => setRetryToken((t) => t + 1)}
              className="px-2.5 py-1 rounded bg-panel hover:bg-elevated border border-subtle text-xs text-accent cursor-pointer transition-colors"
            >
              Retry Connection
            </button>
          </div>
        ) : filteredTree.length === 0 ? (
          <div className="p-4 text-center text-ink-muted font-sans">
            <p className="text-[11px]">No matching files or symbols found.</p>
          </div>
        ) : (
          filteredTree.map((fileNode) => {
            const isExpanded = Boolean(expandedFiles[fileNode.filePath]);
            const outline = groupedOutlines.get(fileNode.filePath);

            const renderSymbolRow = (symbol: FileSymbolNode, nestedClassOwner?: string) => {
              const isSymbolActive = symbol.id === activeChunkId;
              const isClass = symbol.astNodeType === 'ClassDef';
              const isAsync = symbol.astNodeType === 'AsyncFunctionDef';
              const displayLabel = nestedClassOwner
                ? symbol.identifier.slice(nestedClassOwner.length + 1)
                : symbol.identifier;
              const kindTag = isClass ? 'cls' : isAsync ? 'async' : nestedClassOwner ? 'mth' : 'fn';

              return (
                <button
                  key={symbol.id}
                  type="button"
                  data-testid={`tree-symbol-${symbol.identifier}`}
                  aria-current={isSymbolActive ? 'true' : undefined}
                  onClick={() => onSelectSymbol(symbol, fileNode.filePath)}
                  className={`w-full text-left flex items-center justify-between px-2 py-1 rounded cursor-pointer transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-accent ${
                    isSymbolActive
                      ? 'bg-accent-tint border border-accent-border text-accent font-semibold'
                      : 'hover:bg-elevated text-ink-muted hover:text-ink border border-transparent'
                  }`}
                  title={`${symbol.identifier} (${isClass ? 'Class' : nestedClassOwner ? 'Method' : isAsync ? 'Async Function' : 'Function'}, Lines ${symbol.startLine}-${symbol.endLine})`}
                >
                  <div className="flex items-center gap-1.5 truncate min-w-0">
                    {isClass ? (
                      <Cube size={12} weight="duotone" className="text-accent shrink-0" />
                    ) : (
                      <Code size={12} weight="regular" className="text-teal-fg shrink-0" />
                    )}
                    <span className="truncate">{displayLabel}</span>
                  </div>
                  <span className="flex items-center gap-1 shrink-0 ml-1">
                    <span
                      className={`text-[9px] font-mono px-1 rounded ${
                        isClass ? 'text-accent bg-accent-tint' : 'text-ink-muted'
                      }`}
                    >
                      {kindTag}
                    </span>
                    <span className="text-[9px] text-ink-muted font-mono tabular-nums">
                      L{symbol.startLine}
                    </span>
                  </span>
                </button>
              );
            };

            return (
              <div key={fileNode.filePath} className="space-y-0.5" data-testid={`tree-file-${fileNode.fileName}`}>
                {/* File Row */}
                <div className="flex items-center gap-0.5 group rounded hover:bg-elevated transition-colors">
                  <button
                    type="button"
                    aria-expanded={fileNode.symbolsCount > 0 ? isExpanded : undefined}
                    onClick={() => {
                      if (fileNode.symbolsCount === 0 && onOpenFile) {
                        onOpenFile(fileNode.filePath, fileNode.fileName);
                      } else {
                        toggleFile(fileNode.filePath);
                      }
                    }}
                    className="flex-1 min-w-0 text-left flex items-center justify-between px-2 py-1 rounded text-ink-secondary hover:text-ink cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-accent"
                    title={
                      fileNode.symbolsCount === 0
                        ? `Open ${fileNode.filePath}`
                        : `${fileNode.filePath} — click to expand definitions`
                    }
                  >
                    <div className="flex items-center gap-1.5 truncate">
                      {fileNode.symbolsCount > 0 ? (
                        isExpanded ? (
                          <CaretDown size={11} weight="bold" className="text-ink-muted shrink-0" />
                        ) : (
                          <CaretRight size={11} weight="bold" className="text-ink-muted shrink-0" />
                        )
                      ) : (
                        <span className="w-[11px] shrink-0" aria-hidden="true" />
                      )}
                      <FileCode size={14} weight="regular" className="text-ink-muted shrink-0" />
                      <span className="truncate font-medium">{fileNode.fileName}</span>
                    </div>
                    <span className="text-[10px] text-ink-muted group-hover:text-ink-secondary font-sans tabular-nums">
                      {fileNode.symbolsCount}
                    </span>
                  </button>
                  {onOpenFile && (
                    <button
                      type="button"
                      data-testid={`tree-open-file-${fileNode.fileName}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenFile(fileNode.filePath, fileNode.fileName);
                      }}
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 px-1.5 py-0.5 mr-1 rounded text-[10px] font-mono text-accent hover:bg-accent-tint cursor-pointer transition-opacity shrink-0 focus:outline-none focus-visible:ring-1 focus-visible:ring-accent"
                      title={`Open full file ${fileNode.fileName} in Source view`}
                    >
                      Open
                    </button>
                  )}
                </div>

                {/* Nested Class -> Method Outline */}
                {isExpanded && outline && (
                  <div className="pl-3 space-y-0.5 border-l border-subtle ml-2.5">
                    {outline.topLevelSymbols.map((symbol) => {
                      const childMethods =
                        symbol.astNodeType === 'ClassDef'
                          ? outline.classMap.get(symbol.identifier) || []
                          : [];
                      return (
                        <div key={symbol.id} className="space-y-0.5">
                          {renderSymbolRow(symbol)}
                          {childMethods.length > 0 && (
                            <div
                              data-testid={`tree-class-children-${symbol.identifier}`}
                              className="pl-3 ml-2 border-l border-subtle space-y-0.5"
                            >
                              {childMethods.map((methodSym) =>
                                renderSymbolRow(methodSym, symbol.identifier)
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
