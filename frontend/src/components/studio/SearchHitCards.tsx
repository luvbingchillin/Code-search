import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Code2,
  FileCode2,
  FolderGit2,
  Search,
} from 'lucide-react';
import {
  AstCodeChunk,
  MatchLinePreview,
  SearchMatcherMode,
  SearchScopeMode,
} from '../../types';

export interface SearchHitCardsProps {
  hits: AstCodeChunk[];
  matcher?: SearchMatcherMode;
  scope?: SearchScopeMode;
  groupName?: string;
  onSelectHit: (chunkId: string, lineNumber?: number) => void;
}

const DEFAULT_VISIBLE_HITS = 6;

const MATCH_KIND_STYLE: Record<
  string,
  { label: string; className: string }
> = {
  exact: {
    label: 'Exact',
    className: 'bg-amber-950/60 border-amber-500/40 text-amber-300',
  },
  regex: {
    label: 'Regex',
    className: 'bg-amber-950/60 border-amber-500/40 text-amber-300',
  },
  fts: {
    label: 'Keyword',
    className: 'bg-sky-950/60 border-sky-500/40 text-sky-300',
  },
  hybrid: {
    label: 'Hybrid',
    className: 'bg-sky-950/60 border-sky-500/40 text-sky-300',
  },
  semantic: {
    label: 'Semantic',
    className: 'bg-indigo-950/60 border-indigo-500/40 text-indigo-300',
  },
};

function renderHighlightedLineText(
  lineText: string,
  matchSpans?: number[][]
): React.ReactNode {
  if (!matchSpans || matchSpans.length === 0) {
    return lineText;
  }

  const normalized = [...matchSpans]
    .filter(
      (span) =>
        Array.isArray(span) &&
        span.length >= 2 &&
        typeof span[0] === 'number' &&
        typeof span[1] === 'number' &&
        span[1] > span[0]
    )
    .sort((a, b) => a[0] - b[0]);

  if (normalized.length === 0) {
    return lineText;
  }

  const nodes: React.ReactNode[] = [];
  let cursor = 0;

  normalized.forEach(([rawStart, rawEnd], idx) => {
    const start = Math.max(cursor, Math.min(rawStart, lineText.length));
    const end = Math.max(start, Math.min(rawEnd, lineText.length));
    if (start > cursor) {
      nodes.push(lineText.slice(cursor, start));
    }
    if (end > start) {
      nodes.push(
        <mark
          key={`m-${idx}-${start}-${end}`}
          className="bg-amber-400/25 text-amber-200 border-b border-amber-400/60 rounded-[2px] px-0.5"
        >
          {lineText.slice(start, end)}
        </mark>
      );
    }
    cursor = end;
  });

  if (cursor < lineText.length) {
    nodes.push(lineText.slice(cursor));
  }

  return nodes;
}

function getDisplayLines(hit: AstCodeChunk): MatchLinePreview[] {
  if (hit.matchLines && hit.matchLines.length > 0) {
    return hit.matchLines.slice(0, 3);
  }
  const codeLines = (hit.code || '').split(/\r?\n/);
  const previews: MatchLinePreview[] = [];
  const baseLine = hit.startLine || 1;
  for (let i = 0; i < codeLines.length && previews.length < 2; i++) {
    const line = codeLines[i];
    if (line.trim().length > 0 || previews.length === 0) {
      previews.push({
        lineNumber: baseLine + i,
        lineText: line,
        matchSpans: [],
      });
    }
  }
  return previews;
}

export const SearchHitCards: React.FC<SearchHitCardsProps> = ({
  hits,
  matcher = 'hybrid',
  scope = 'active',
  groupName,
  onSelectHit,
}) => {
  const [expanded, setExpanded] = useState(false);

  const uniqueFileCount = useMemo(() => {
    const files = new Set<string>();
    hits.forEach((hit) => {
      files.add(`${hit.repoFullName || ''}::${hit.filePath}`);
    });
    return files.size;
  }, [hits]);

  const showRepoBadge = useMemo(() => {
    if (scope === 'group' || scope === 'all') return true;
    const repos = new Set(
      hits
        .map((h) => (h.repoFullName || '').trim().toLowerCase())
        .filter((r) => r && r !== 'local')
    );
    return repos.size > 1;
  }, [hits, scope]);

  if (!hits || hits.length === 0) return null;

  const visibleHits = expanded ? hits : hits.slice(0, DEFAULT_VISIBLE_HITS);
  const hiddenCount = Math.max(0, hits.length - DEFAULT_VISIBLE_HITS);

  return (
    <section
      data-testid="search-hit-cards"
      aria-label="Ranked code search matches"
      className="space-y-2.5"
    >
      {/* Telemetry Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <div className="flex items-center space-x-2">
          <Search className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <span className="font-medium text-slate-200 tabular-nums">
            {hits.length} {hits.length === 1 ? 'result' : 'results'}
          </span>
          <span className="text-slate-400">·</span>
          <span className="tabular-nums">
            {uniqueFileCount} {uniqueFileCount === 1 ? 'file' : 'files'}
          </span>
          {scope === 'group' && groupName && (
            <>
              <span className="text-slate-400">·</span>
              <span
                data-testid="hit-cards-group-badge"
                className="px-1.5 py-0.5 rounded bg-sky-950/60 border border-sky-500/30 text-sky-300 font-mono text-[11px]"
              >
                Group: {groupName}
              </span>
            </>
          )}
          {scope === 'all' && (
            <>
              <span className="text-slate-400">·</span>
              <span className="px-1.5 py-0.5 rounded bg-sky-950/60 border border-sky-500/30 text-sky-300 font-mono text-[11px]">
                All Repos
              </span>
            </>
          )}
        </div>

        <span className="font-mono text-[11px] text-slate-400 uppercase tracking-wider">
          {matcher} match
        </span>
      </div>

      {/* Hit Cards */}
      <div className="space-y-2">
        {visibleHits.map((hit, idx) => {
          const previewLines = getDisplayLines(hit);
          const firstLine = previewLines[0]?.lineNumber ?? hit.startLine;
          const kindKey = (hit.matchKind || matcher || 'hybrid').toLowerCase();
          const kindBadge = MATCH_KIND_STYLE[kindKey] || MATCH_KIND_STYLE.hybrid;
          const repoLabel =
            showRepoBadge &&
            hit.repoFullName &&
            hit.repoFullName.toLowerCase() !== 'local'
              ? hit.repoFullName
              : null;

          return (
            <div
              key={hit.id}
              data-testid={`search-hit-card-${idx}`}
              role="button"
              tabIndex={0}
              onClick={() => onSelectHit(hit.id, firstLine)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectHit(hit.id, firstLine);
                }
              }}
              className="group rounded-xl bg-[#0c111d] hover:bg-[#101727] border border-slate-800/90 hover:border-sky-500/45 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 overflow-hidden"
            >
              {/* Card Header */}
              <div className="px-3 py-2 border-b border-slate-800/70 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center space-x-2 min-w-0">
                  <FileCode2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  {repoLabel && (
                    <span className="inline-flex items-center space-x-1 px-1.5 py-0.5 rounded bg-[#070a12] border border-slate-700/80 text-slate-300 font-mono text-[10px] shrink-0">
                      <FolderGit2 className="w-2.5 h-2.5 text-slate-400" />
                      <span>{repoLabel}</span>
                    </span>
                  )}
                  <span
                    className="font-mono text-xs text-sky-300 group-hover:text-sky-200 truncate"
                    title={hit.filePath}
                  >
                    {hit.filePath}
                  </span>
                  <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                    :{hit.startLine}–{hit.endLine}
                  </span>
                </div>

                <div className="flex items-center space-x-1.5 shrink-0">
                  <span className="inline-flex items-center space-x-1 px-1.5 py-0.5 rounded bg-slate-900/90 border border-slate-800 text-slate-200 font-mono text-[10px]">
                    <Code2 className="w-2.5 h-2.5 text-sky-400" />
                    <span className="max-w-[160px] truncate">{hit.identifier}</span>
                  </span>
                  {kindKey !== matcher && (
                    <span
                      className={`px-1.5 py-0.5 rounded border font-mono text-[10px] ${kindBadge.className}`}
                    >
                      {kindBadge.label}
                    </span>
                  )}
                </div>
              </div>

              {/* Matched Code Line Previews */}
              {previewLines.length > 0 && (
                <div className="bg-[#05080f] divide-y divide-slate-800/40 font-mono text-[11.5px] leading-relaxed">
                  {previewLines.map((line) => (
                    <button
                      key={`${hit.id}-L${line.lineNumber}`}
                      type="button"
                      data-testid={`hit-line-jump-${line.lineNumber}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectHit(hit.id, line.lineNumber);
                      }}
                      className="w-full text-left flex items-start hover:bg-sky-950/30 transition-colors cursor-pointer focus:outline-none focus-visible:bg-sky-950/40"
                      title={`Inspect line ${line.lineNumber} in ${hit.filePath}`}
                    >
                      <span className="w-12 shrink-0 px-2 py-0.5 text-right select-none text-slate-400 tabular-nums border-r border-slate-800/60 bg-[#080c16]">
                        {line.lineNumber}
                      </span>
                      <code className="px-3 py-0.5 text-slate-200 whitespace-pre-wrap break-all flex-1">
                        {renderHighlightedLineText(line.lineText, line.matchSpans)}
                      </code>
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Expand / Collapse remaining hits */}
      {hiddenCount > 0 && (
        <button
          type="button"
          data-testid="toggle-all-search-hits-btn"
          onClick={() => setExpanded((prev) => !prev)}
          className="w-full py-1.5 px-3 rounded-lg bg-[#0c111d] hover:bg-[#121929] border border-slate-800 text-xs font-medium text-slate-300 hover:text-sky-300 flex items-center justify-center space-x-1.5 transition-colors cursor-pointer emil-press"
        >
          {expanded ? (
            <>
              <ChevronUp className="w-3.5 h-3.5" />
              <span>Show top {DEFAULT_VISIBLE_HITS} matches</span>
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5" />
              <span>Show all {hits.length} matches (+{hiddenCount} more)</span>
            </>
          )}
        </button>
      )}
    </section>
  );
};
