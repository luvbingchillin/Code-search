import React, { useMemo, useState } from 'react';
import {
  CaretDown,
  CaretUp,
  Code,
  FileCode,
  GitBranch,
  MagnifyingGlass,
} from '@phosphor-icons/react';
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
// Non-uniform decaying stagger (Emil design-eng: crisp, <100ms spread, never blocks clicks)
const CARD_STAGGER_MS = [25, 45, 60, 75, 85, 95] as const;

const MATCH_KIND_STYLE: Record<
  string,
  { label: string; className: string }
> = {
  exact: {
    label: 'Exact',
    className: 'bg-warn-tint border-warn-border text-warn',
  },
  regex: {
    label: 'Regex',
    className: 'bg-warn-tint border-warn-border text-warn',
  },
  fts: {
    label: 'Keyword',
    className: 'bg-accent-tint border-accent-border text-accent',
  },
  hybrid: {
    label: 'Hybrid',
    className: 'bg-accent-tint border-accent-border text-accent',
  },
  semantic: {
    label: 'Semantic',
    className: 'bg-indigo-tint border-indigo-border text-indigo-fg',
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
          className="bg-warn-mark text-warn-mark-fg border-b border-warn rounded-[2px] px-0.5"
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

export const SearchHitCards: React.FC<SearchHitCardsProps> = React.memo(({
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
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted emil-hit-header">
        <div className="flex items-center gap-2">
          <MagnifyingGlass size={14} weight="duotone" className="text-accent shrink-0" />
          <span className="font-medium text-ink tabular-nums">
            {hits.length} {hits.length === 1 ? 'result' : 'results'}
          </span>
          <span className="text-ink-muted">·</span>
          <span className="tabular-nums">
            {uniqueFileCount} {uniqueFileCount === 1 ? 'file' : 'files'}
          </span>
          {scope === 'group' && groupName && (
            <>
              <span className="text-ink-muted">·</span>
              <span
                data-testid="hit-cards-group-badge"
                className="px-1.5 py-0.5 rounded bg-accent-tint border border-accent-border text-accent font-mono text-[11px]"
              >
                Group: {groupName}
              </span>
            </>
          )}
          {scope === 'all' && (
            <>
              <span className="text-ink-muted">·</span>
              <span className="px-1.5 py-0.5 rounded bg-accent-tint border border-accent-border text-accent font-mono text-[11px]">
                All Repos
              </span>
            </>
          )}
        </div>

        <span className="font-mono text-[11px] text-ink-muted uppercase tracking-wider">
          {matcher} match
        </span>
      </div>

      {/* Hit Cards (Accessible flat button structure — zero nested interactive elements) */}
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

          const isExpandedCard = idx >= DEFAULT_VISIBLE_HITS;
          const staggerDelayMs = isExpandedCard
            ? Math.min((idx - DEFAULT_VISIBLE_HITS) * 20, 80)
            : CARD_STAGGER_MS[idx] ?? 95;

          return (
            <article
              key={hit.id}
              style={{ animationDelay: `${staggerDelayMs}ms` }}
              className={`rounded-xl bg-panel border border-subtle hover:border-accent-border transition-colors overflow-hidden ${
                isExpandedCard ? 'emil-hit-card-extra' : 'emil-hit-card'
              }`}
            >
              {/* Card Header Button */}
              <button
                type="button"
                data-testid={`search-hit-card-${idx}`}
                onClick={() => onSelectHit(hit.id, firstLine)}
                className="group w-full text-left px-3 py-2 border-b border-subtle hover:bg-elevated flex flex-wrap items-center justify-between gap-2 cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <FileCode size={14} weight="duotone" className="text-accent shrink-0" />
                  {repoLabel && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-canvas border border-subtle text-ink-secondary font-mono text-[10px] shrink-0">
                      <GitBranch size={11} weight="regular" className="text-ink-muted" />
                      <span>{repoLabel}</span>
                    </span>
                  )}
                  <span
                    className="font-mono text-xs text-accent group-hover:text-accent-strong truncate"
                    title={hit.filePath}
                  >
                    {hit.filePath}
                  </span>
                  <span className="font-mono text-[11px] text-ink-muted tabular-nums shrink-0">
                    :{hit.startLine}–{hit.endLine}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-canvas border border-subtle text-ink-secondary font-mono text-[10px]">
                    <Code size={11} weight="regular" className="text-accent" />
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
              </button>

              {/* Matched Code Line Previews (Sibling Buttons) */}
              {previewLines.length > 0 && (
                <div className="bg-code divide-y divide-subtle/60 font-mono text-[11.5px] leading-relaxed">
                  {previewLines.map((line) => (
                    <button
                      key={`${hit.id}-L${line.lineNumber}`}
                      type="button"
                      data-testid={`hit-line-jump-${line.lineNumber}`}
                      onClick={() => onSelectHit(hit.id, line.lineNumber)}
                      className="w-full text-left flex items-start hover:bg-accent-tint transition-colors cursor-pointer focus:outline-none focus-visible:bg-accent-tint"
                      title={`Inspect line ${line.lineNumber} in ${hit.filePath}`}
                    >
                      <span className="w-12 shrink-0 px-2 py-0.5 text-right select-none text-ink-muted tabular-nums border-r border-subtle bg-gutter">
                        {line.lineNumber}
                      </span>
                      <code className="px-3 py-0.5 text-ink whitespace-pre-wrap break-all flex-1">
                        {renderHighlightedLineText(line.lineText, line.matchSpans)}
                      </code>
                    </button>
                  ))}
                </div>
              )}
            </article>
          );
        })}
      </div>

      {/* Expand / Collapse remaining hits */}
      {hiddenCount > 0 && (
        <button
          type="button"
          data-testid="toggle-all-search-hits-btn"
          onClick={() => setExpanded((prev) => !prev)}
          className="w-full py-1.5 px-3 rounded-lg bg-panel hover:bg-elevated border border-subtle hover:border-strong text-xs font-medium text-ink-secondary hover:text-accent flex items-center justify-center gap-1.5 transition-colors cursor-pointer emil-press"
        >
          {expanded ? (
            <>
              <CaretUp size={13} weight="bold" />
              <span>Show top {DEFAULT_VISIBLE_HITS} matches</span>
            </>
          ) : (
            <>
              <CaretDown size={13} weight="bold" />
              <span>Show all {hits.length} matches (+{hiddenCount} more)</span>
            </>
          )}
        </button>
      )}
    </section>
  );
});
SearchHitCards.displayName = 'SearchHitCards';
