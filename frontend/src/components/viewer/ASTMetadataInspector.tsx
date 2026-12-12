import React, { useState, useEffect, useMemo } from 'react';
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowSquareOut,
  CircleNotch,
  Cube,
  GitBranch,
  GitFork,
  Info,
  MagnifyingGlass,
  Package,
  Sparkle,
} from '@phosphor-icons/react';
import { AstCodeChunk, GitHubIssueItem, GitHubRepoMetadata } from '../../types';
import { apiClient } from '../../services/apiClient';
import { CallGraphIcon } from '../icons/StudioIcons';

export const PYTHON_BUILTINS = new Set([
  'str',
  'int',
  'float',
  'bool',
  'list',
  'dict',
  'set',
  'tuple',
  'len',
  'range',
  'enumerate',
  'zip',
  'map',
  'filter',
  'sorted',
  'isinstance',
  'issubclass',
  'hasattr',
  'getattr',
  'setattr',
  'delattr',
  'open',
  'print',
  'type',
  'id',
  'super',
  'iter',
  'next',
  'min',
  'max',
  'sum',
  'any',
  'all',
  'abs',
  'repr',
  'format',
  'chr',
  'ord',
  'callable',
]);

const formatKind = (chunk: AstCodeChunk): string => {
  const isMethod = Boolean(chunk.identifier && chunk.identifier.includes('.'));
  switch (chunk.astNodeType) {
    case 'FunctionDef':
      return isMethod ? 'method' : 'fn';
    case 'AsyncFunctionDef':
      return isMethod ? 'async method' : 'async fn';
    case 'ClassDef':
      return 'class';
    case 'Module':
      return 'module';
    case 'Assign':
      return 'var';
    default:
      return String(chunk.astNodeType).replace(/Def$/, '').toLowerCase();
  }
};

function escapeRegExp(s: string): string {
  return s.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
}

function partitionImports(
  imports: string[],
  chunk: AstCodeChunk
): { usedImports: string[]; unusedFileImports: string[] } {
  const searchCorpus = [
    chunk.code || '',
    ...(chunk.parameters || []),
    ...(chunk.decorators || []),
    ...(chunk.bases || []),
  ].join('\n');

  const usedImports: string[] = [];
  const unusedFileImports: string[] = [];

  for (const imp of imports) {
    const clean = imp.replace(/^import\s+/, '').trim().replace(/^\.+/, '');
    if (!clean) continue;
    const parts = clean.split('.').filter(Boolean);
    const leaf = parts[parts.length - 1] || clean;
    const root = parts[0] || clean;
    const isUsed =
      new RegExp(`\\b${escapeRegExp(clean)}\\b`).test(searchCorpus) ||
      new RegExp(`\\b${escapeRegExp(leaf)}\\b`).test(searchCorpus) ||
      new RegExp(`\\b${escapeRegExp(root)}\\b`).test(searchCorpus);

    if (isUsed) {
      usedImports.push(imp);
    } else {
      unusedFileImports.push(imp);
    }
  }
  return { usedImports, unusedFileImports };
}

export interface CallerReference {
  id: string;
  identifier: string;
  filePath?: string;
  startLine?: number;
}

export interface ClassMethodReference {
  id: string;
  identifier: string;
  astNodeType: string;
  startLine: number;
}

interface ASTMetadataInspectorProps {
  chunk: AstCodeChunk | null;
  isOpen: boolean;
  onClose: () => void;
  onSelectCall?: (callIdentifier: string) => Promise<boolean | void> | boolean | void;
  callers?: CallerReference[];
  onSelectCaller?: (callerId: string, identifier: string) => void;
  classMethods?: ClassMethodReference[];
  subclasses?: CallerReference[];
  localCallIdentifiers?: Set<string>;
  canGoBack?: boolean;
  onGoBack?: () => void;
  githubMeta?: GitHubRepoMetadata | null;
  repoScopeId?: string | null;
  onSelectSimilarChunk?: (chunk: AstCodeChunk) => void;
}

export const ASTMetadataInspector: React.FC<ASTMetadataInspectorProps> = ({
  chunk,
  isOpen,
  onClose,
  onSelectCall,
  callers = [],
  onSelectCaller,
  classMethods = [],
  subclasses = [],
  localCallIdentifiers,
  canGoBack = false,
  onGoBack,
  githubMeta,
  repoScopeId,
  onSelectSimilarChunk,
}) => {
  const [callNotice, setCallNotice] = useState<string | null>(null);
  const [showAllFileImports, setShowAllFileImports] = useState<boolean>(false);

  // On-demand Semantic Similar Code state
  const [similarChunks, setSimilarChunks] = useState<AstCodeChunk[] | null>(null);
  const [isLoadingSimilar, setIsLoadingSimilar] = useState<boolean>(false);
  const [similarError, setSimilarError] = useState<string | null>(null);

  // On-demand Public GitHub Issues state (strictly gated on githubMeta presence)
  const [ghIssues, setGhIssues] = useState<GitHubIssueItem[] | null>(null);
  const [isLoadingIssues, setIsLoadingIssues] = useState<boolean>(false);
  const [issuesError, setIssuesError] = useState<string | null>(null);

  useEffect(() => {
    setCallNotice(null);
    setShowAllFileImports(false);
    setSimilarChunks(null);
    setSimilarError(null);
    setGhIssues(null);
    setIssuesError(null);
  }, [chunk?.id, isOpen]);

  const handleLoadSimilarCode = async () => {
    if (!chunk) return;
    setIsLoadingSimilar(true);
    setSimilarError(null);
    try {
      const resp = await apiClient.getSimilarChunks(chunk.id, {
        topK: 5,
        repoId: repoScopeId ?? undefined,
      });
      setSimilarChunks(resp.chunks || []);
    } catch (err: any) {
      setSimilarChunks([]);
      setSimilarError(err?.message || 'Unable to fetch similar code recommendations.');
    } finally {
      setIsLoadingSimilar(false);
    }
  };

  const handleLoadGitHubIssues = async () => {
    if (!chunk || !githubMeta) return;
    setIsLoadingIssues(true);
    setIssuesError(null);
    const searchIdent = chunk.identifier.includes('.')
      ? chunk.identifier.split('.').pop() || chunk.identifier
      : chunk.identifier;
    try {
      const resp = await apiClient.searchGitHubIssues(
        githubMeta.owner,
        githubMeta.repo,
        searchIdent,
        { perPage: 5 }
      );
      setGhIssues(resp.items || []);
    } catch (err: any) {
      setGhIssues([]);
      setIssuesError(err?.message || 'Unable to load related GitHub issues.');
    } finally {
      setIsLoadingIssues(false);
    }
  };

  const { usedImports, unusedFileImports } = useMemo(() => {
    if (!chunk || !chunk.imports || chunk.imports.length === 0) {
      return { usedImports: [], unusedFileImports: [] };
    }
    return partitionImports(chunk.imports, chunk);
  }, [chunk]);

  const sortedCalls = useMemo(() => {
    const raw = chunk?.calls || [];
    if (raw.length === 0) return [];
    const isLocalCall = (rawCall: string) => {
      if (!localCallIdentifiers || localCallIdentifiers.size === 0) return true;
      const clean = rawCall.replace(/^self\./, '').trim();
      const base = clean.split('.').pop() || clean;
      return (
        localCallIdentifiers.has(rawCall) ||
        localCallIdentifiers.has(clean) ||
        localCallIdentifiers.has(base)
      );
    };
    const localNonBuiltin: string[] = [];
    const extNonBuiltin: string[] = [];
    const builtins: string[] = [];
    for (const c of raw) {
      const clean = c.replace(/^self\./, '');
      if (PYTHON_BUILTINS.has(clean)) {
        builtins.push(c);
      } else if (isLocalCall(c)) {
        localNonBuiltin.push(c);
      } else {
        extNonBuiltin.push(c);
      }
    }
    return [
      ...localNonBuiltin.map((name) => ({ name, kind: 'local' as const })),
      ...extNonBuiltin.map((name) => ({ name, kind: 'external' as const })),
      ...builtins.map((name) => ({ name, kind: 'builtin' as const })),
    ];
  }, [chunk?.calls, localCallIdentifiers]);

  const handleCallClick = async (call: string) => {
    setCallNotice(null);
    if (!onSelectCall) return;
    const res = await onSelectCall(call);
    if (res === false) {
      setCallNotice(`External symbol '${call}' is not defined in this repository.`);
    }
  };

  if (!isOpen || !chunk) return null;

  const displayedImports =
    usedImports.length > 0
      ? showAllFileImports
        ? [...usedImports, ...unusedFileImports]
        : usedImports
      : unusedFileImports;

  const hasRelationships =
    callers.length > 0 ||
    sortedCalls.length > 0 ||
    (chunk.bases && chunk.bases.length > 0) ||
    subclasses.length > 0 ||
    classMethods.length > 0;

  return (
    <div
      data-testid="ast-metadata-inspector"
      className="border-t border-strong bg-panel p-3.5 max-h-60 overflow-y-auto text-xs font-mono space-y-2.5 studio-shadow-elevated"
    >
      <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-subtle">
        <div className="flex items-center gap-2 text-ink font-semibold min-w-0">
          <CallGraphIcon size={14} active className="text-accent shrink-0" />
          <span className="shrink-0">Calls &amp; References</span>
          <span className="px-1.5 py-0.2 rounded bg-elevated text-teal-fg border border-subtle text-[10px] shrink-0">
            {formatKind(chunk)}
          </span>
          <span className="text-ok text-[11px] truncate max-w-[200px]">
            {chunk.identifier}
          </span>
          <span className="text-ink-muted text-[10px] font-normal hidden sm:inline tabular-nums shrink-0">
            L{chunk.startLine}–{chunk.endLine}
          </span>
          {canGoBack && onGoBack && (
            <button
              type="button"
              data-testid="ast-nav-back-btn"
              onClick={onGoBack}
              className="ml-1 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-elevated hover:bg-accent-tint text-accent border border-subtle hover:border-accent-border text-[11px] font-mono cursor-pointer transition-colors shrink-0"
              title="Return to previous definition"
            >
              <ArrowLeft size={12} weight="bold" />
              <span>Back</span>
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-ink-muted hover:text-ink text-xs px-2 py-0.5 rounded hover:bg-elevated border border-subtle cursor-pointer shrink-0 transition-colors"
        >
          Close
        </button>
      </div>

      {callNotice && (
        <div
          data-testid="external-call-notice"
          className="flex items-center gap-2 px-2.5 py-1.5 rounded bg-warn-tint border border-warn-border text-warn text-xs"
        >
          <Info size={14} weight="duotone" className="text-warn shrink-0" />
          <span>{callNotice}</span>
        </div>
      )}

      {/* Class Inheritance: Bases */}
      {chunk.bases && chunk.bases.length > 0 && (
        <div className="pt-0.5" data-testid="ast-bases-section">
          <div className="text-ink-muted flex items-center gap-1 mb-1">
            <GitFork size={12} weight="duotone" className="text-violet-fg" />
            <span>Inherits ({chunk.bases.length}):</span>
          </div>
          <div className="flex flex-wrap gap-1">
            {chunk.bases.map((baseName, i) => (
              <button
                key={`${baseName}-${i}`}
                type="button"
                data-testid={`base-badge-${baseName}`}
                onClick={() => handleCallClick(baseName)}
                className="px-2 py-0.5 rounded bg-violet-tint hover:bg-elevated text-violet-fg border border-violet-border text-[11px] font-mono cursor-pointer transition-colors"
                title={`Jump to base class ${baseName}`}
              >
                {baseName} ↗
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Subclasses */}
      {subclasses.length > 0 && (
        <div className="pt-0.5" data-testid="ast-subclasses-section">
          <div className="text-ink-muted flex items-center gap-1 mb-1">
            <GitFork size={12} weight="duotone" className="text-indigo-fg" />
            <span>Subclasses ({subclasses.length}):</span>
          </div>
          <div className="flex flex-wrap gap-1">
            {subclasses.map((sub, i) => (
              <button
                key={`${sub.id}-${i}`}
                type="button"
                data-testid={`subclass-badge-${sub.identifier}`}
                onClick={() => onSelectCaller?.(sub.id, sub.identifier)}
                className="px-2 py-0.5 rounded bg-indigo-tint hover:bg-elevated text-indigo-fg border border-indigo-border text-[11px] font-mono cursor-pointer transition-colors"
              >
                ↙ {sub.identifier}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Class Methods Jump List */}
      {chunk.astNodeType === 'ClassDef' && classMethods.length > 0 && (
        <div className="pt-0.5" data-testid="ast-methods-section">
          <div className="text-ink-muted flex items-center gap-1 mb-1">
            <Cube size={12} weight="duotone" className="text-accent" />
            <span>Methods ({classMethods.length}):</span>
          </div>
          <div className="flex flex-wrap gap-1">
            {classMethods.map((m) => {
              const shortName = m.identifier.includes('.')
                ? m.identifier.split('.').slice(1).join('.')
                : m.identifier;
              return (
                <button
                  key={m.id}
                  type="button"
                  data-testid={`class-method-badge-${m.identifier}`}
                  onClick={() => onSelectCaller?.(m.id, m.identifier)}
                  className="px-2 py-0.5 rounded bg-canvas hover:bg-accent-tint text-accent border border-subtle hover:border-accent-border text-[11px] font-mono cursor-pointer transition-colors"
                  title={`${m.identifier} (Line ${m.startLine})`}
                >
                  {shortName}()
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Incoming Callers */}
      <div className="pt-0.5" data-testid="ast-callers-section">
        <div className="text-ink-muted flex items-center gap-1 mb-1">
          <ArrowDownLeft size={12} weight="bold" className="text-accent" />
          <span>Called By ({callers.length}):</span>
        </div>
        {callers.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {callers.map((caller, i) => (
              <button
                key={`${caller.id}-${i}`}
                type="button"
                onClick={() => onSelectCaller?.(caller.id, caller.identifier)}
                data-testid={`caller-badge-${caller.identifier}`}
                title={
                  caller.filePath
                    ? `${caller.identifier} (${caller.filePath}${caller.startLine ? `:${caller.startLine}` : ''})`
                    : caller.identifier
                }
                className="px-2 py-0.5 rounded bg-accent-tint hover:bg-accent-tint-hover text-accent hover:text-accent-strong border border-accent-border text-[11px] font-mono cursor-pointer transition-colors inline-flex items-center"
              >
                ↙ {caller.identifier}
              </button>
            ))}
          </div>
        ) : (
          <div className="text-[11px] text-ink-muted italic">
            {hasRelationships
              ? 'Entrypoint / no internal repo callers indexed'
              : 'No internal repo callers indexed'}
          </div>
        )}
      </div>

      {/* Outgoing Calls */}
      {sortedCalls.length > 0 && (
        <div className="pt-0.5" data-testid="ast-calls-section">
          <div className="text-ink-muted flex items-center gap-1 mb-1">
            <GitBranch size={12} weight="duotone" className="text-ok" />
            <span>Calls ({sortedCalls.length}):</span>
          </div>
          <div className="flex flex-wrap gap-1">
            {sortedCalls.map(({ name: call, kind }, i) => {
              if (kind === 'builtin') {
                return (
                  <span
                    key={`${call}-${i}`}
                    data-testid={`call-builtin-${call}`}
                    title="Python built-in function"
                    className="px-2 py-0.5 rounded bg-canvas text-ink-muted border border-subtle text-[11px] font-mono inline-flex items-center gap-1 cursor-default select-none"
                  >
                    <span>{call}</span>
                    <span className="text-[10px] text-ink-muted font-sans tracking-wide">built-in</span>
                  </span>
                );
              }

              const isLocal = kind === 'local';
              return (
                <button
                  key={`${call}-${i}`}
                  type="button"
                  onClick={() => handleCallClick(call)}
                  data-testid={`call-badge-${call}`}
                  title={isLocal ? `Jump to local definition '${call}'` : `Lookup '${call}'`}
                  className={`px-2 py-0.5 rounded border text-[11px] font-mono cursor-pointer transition-colors inline-flex items-center ${
                    isLocal
                      ? 'bg-ok-tint hover:bg-elevated text-ok border-ok-border'
                      : 'bg-canvas hover:bg-elevated text-ink-secondary border-subtle hover:border-strong'
                  }`}
                >
                  {call} ↗
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Used Imports */}
      {displayedImports.length > 0 && (
        <div className="pt-0.5" data-testid="ast-imports-section">
          <div className="flex items-center justify-between mb-1">
            <div className="text-ink-muted flex items-center gap-1">
              <Package size={12} weight="duotone" className="text-accent" />
              <span>
                {usedImports.length > 0
                  ? `Used Imports (${usedImports.length}):`
                  : `File Imports (${unusedFileImports.length}):`}
              </span>
              {usedImports.length === 0 && (
                <span className="text-[11px] text-ink-muted italic ml-1">
                  (module-level)
                </span>
              )}
            </div>
            {usedImports.length > 0 && unusedFileImports.length > 0 && (
              <button
                type="button"
                data-testid="toggle-unused-imports-btn"
                onClick={() => setShowAllFileImports((prev) => !prev)}
                className="text-[10px] text-accent hover:text-accent-strong hover:underline cursor-pointer"
              >
                {showAllFileImports
                  ? 'Hide unused file imports'
                  : `+${unusedFileImports.length} unused in file`}
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1">
            {displayedImports.map((imp, i) => {
              const isUsed = usedImports.includes(imp);
              return (
                <span
                  key={`${imp}-${i}`}
                  data-testid={`import-badge-${imp}`}
                  className={`px-2 py-0.5 rounded border text-[11px] font-mono ${
                    isUsed
                      ? 'bg-canvas text-accent border-subtle'
                      : 'bg-chrome text-ink-muted border-subtle'
                  }`}
                >
                  {imp}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* Semantic Similar Code Recommendations (On-Demand Local Vector Neighbors) */}
      <div className="pt-1.5 border-t border-subtle" data-testid="ast-similar-code-section">
        <div className="flex items-center justify-between gap-2 mb-1">
          <span className="text-ink-muted flex items-center gap-1">
            <Sparkle size={12} weight="duotone" className="text-accent" />
            <span>Similar Code</span>
          </span>
          <button
            type="button"
            data-testid="load-similar-code-btn"
            disabled={isLoadingSimilar}
            onClick={() => void handleLoadSimilarCode()}
            className="text-[10.5px] text-accent hover:text-accent-strong hover:underline cursor-pointer disabled:opacity-50 inline-flex items-center gap-1"
          >
            {isLoadingSimilar && <CircleNotch size={11} weight="bold" className="animate-spin" />}
            <span>
              {isLoadingSimilar
                ? 'Scanning…'
                : similarChunks !== null
                ? 'Refresh'
                : 'Find Similar Code'}
            </span>
          </button>
        </div>
        {similarError && <p className="text-[11px] text-danger">{similarError}</p>}
        {similarChunks !== null && !similarError && (
          similarChunks.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {similarChunks.map((sim) => (
                <button
                  key={sim.id}
                  type="button"
                  data-testid={`similar-chunk-${sim.id}`}
                  onClick={() => onSelectSimilarChunk?.(sim)}
                  className="px-2 py-0.5 rounded bg-canvas hover:bg-accent-tint border border-subtle hover:border-accent-border text-[11px] font-mono text-ink-secondary hover:text-accent inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  title={`${sim.filePath}:${sim.startLine}-${sim.endLine}`}
                >
                  <span className="truncate max-w-[160px]">{sim.identifier}</span>
                  <span className="text-[9.5px] text-ink-muted">{sim.fileName}</span>
                  {sim.relevanceScore > 0 && (
                    <span className="text-[9.5px] text-accent tabular-nums">
                      {Math.round(sim.relevanceScore * 100)}%
                    </span>
                  )}
                </button>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-ink-muted italic">
              No closely similar definitions found in the current scope.
            </p>
          )
        )}
      </div>

      {/* On-Demand Public GitHub Issues Lookup (Strictly Public Cloned GitHub Repos Only) */}
      {githubMeta && (
        <div className="pt-1.5 border-t border-subtle" data-testid="ast-github-issues-section">
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="text-ink-muted flex items-center gap-1">
              <MagnifyingGlass size={12} weight="duotone" className="text-warn" />
              <span>GitHub Issues ({githubMeta.full_name})</span>
            </span>
            <button
              type="button"
              data-testid="load-github-issues-btn"
              disabled={isLoadingIssues}
              onClick={() => void handleLoadGitHubIssues()}
              className="text-[10.5px] text-accent hover:text-accent-strong hover:underline cursor-pointer disabled:opacity-50 inline-flex items-center gap-1"
            >
              {isLoadingIssues && <CircleNotch size={11} weight="bold" className="animate-spin" />}
              <span>
                {isLoadingIssues
                  ? 'Searching…'
                  : ghIssues !== null
                  ? 'Refresh'
                  : 'Find GitHub Issues'}
              </span>
            </button>
          </div>
          {issuesError && <p className="text-[11px] text-danger">{issuesError}</p>}
          {ghIssues !== null && !issuesError && (
            ghIssues.length > 0 ? (
              <div className="space-y-1">
                {ghIssues.map((issue) => (
                  <a
                    key={issue.number}
                    href={issue.html_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid={`github-issue-${issue.number}`}
                    className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-canvas hover:bg-elevated border border-subtle text-[11px] transition-colors"
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`px-1 py-0.2 rounded text-[9px] uppercase font-semibold shrink-0 ${
                          issue.state === 'open'
                            ? 'bg-ok-tint text-ok border border-ok-border'
                            : 'bg-panel text-ink-muted border border-subtle'
                        }`}
                      >
                        {issue.state}
                      </span>
                      <span className="text-ink-muted shrink-0">#{issue.number}</span>
                      <span className="text-ink truncate font-sans">{issue.title}</span>
                    </span>
                    <ArrowSquareOut size={11} weight="bold" className="text-ink-muted shrink-0" />
                  </a>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-ink-muted italic">
                No public GitHub issues mention this symbol.
              </p>
            )
          )}
        </div>
      )}
    </div>
  );
};
