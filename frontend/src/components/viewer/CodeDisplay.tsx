import React, { useMemo, useEffect, useRef } from 'react';
import Prism from 'prismjs';
import 'prismjs/components/prism-clike';
import 'prismjs/components/prism-markup';
import 'prismjs/components/prism-python';
import 'prismjs/components/prism-javascript';
import 'prismjs/components/prism-typescript';
import 'prismjs/components/prism-jsx';
import 'prismjs/components/prism-tsx';
import 'prismjs/components/prism-json';
import 'prismjs/components/prism-markdown';
import 'prismjs/components/prism-yaml';
import 'prismjs/components/prism-bash';
import 'prismjs/components/prism-sql';
import 'prismjs/components/prism-rust';
import 'prismjs/components/prism-go';
import { CircleNotch, FolderOpen, FolderPlus, SidebarSimple } from '@phosphor-icons/react';
import { AstCodeChunk } from '../../types';

interface CodeDisplayProps {
  chunk: AstCodeChunk | null;
  onOpenConnectRepo?: () => void;
  searchTerm?: string;
  onMatchCountChange?: (count: number) => void;
  currentMatchIndex?: number;
  hasActiveRepo?: boolean;
  onToggleExplorer?: () => void;
  isFullFileMode?: boolean;
  fullFileContent?: string | null;
  isLoadingFullFile?: boolean;
  highlightLine?: number | null;
  highlightLineNonce?: number;
}

const LANG_ALIASES: Record<string, string> = {
  py: 'python',
  python: 'python',
  pyi: 'python',
  ts: 'typescript',
  typescript: 'typescript',
  tsx: 'tsx',
  js: 'javascript',
  javascript: 'javascript',
  jsx: 'jsx',
  json: 'json',
  md: 'markdown',
  markdown: 'markdown',
  yml: 'yaml',
  yaml: 'yaml',
  sh: 'bash',
  bash: 'bash',
  shell: 'bash',
  sql: 'sql',
  rs: 'rust',
  rust: 'rust',
  go: 'go',
  golang: 'go',
  java: 'clike',
  toml: 'yaml',
};

function resolvePrismLanguage(chunk: AstCodeChunk | null): string {
  const explicit = (chunk?.language || '').toLowerCase().trim();
  if (explicit && LANG_ALIASES[explicit]) {
    return LANG_ALIASES[explicit];
  }
  const filePath = (chunk?.filePath || chunk?.fileName || '').toLowerCase();
  const ext = filePath.includes('.') ? filePath.split('.').pop() || '' : '';
  if (ext && LANG_ALIASES[ext]) {
    return LANG_ALIASES[ext];
  }
  if (explicit) return explicit;
  return 'python';
}

const escapeRegex = (s: string) => s.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
const escapeHtml = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
const decodeHtmlEntities = (s: string) =>
  s
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');

/**
 * Highlights all case-insensitive occurrences of `term` across Prism-highlighted HTML,
 * including multi-token phrases spanning across `<span>` tag boundaries (e.g. `def send`, `self.adapters`).
 */
function highlightTermAcrossPrismHtml(
  html: string,
  term: string
): { safeHtml: string; matchCount: number } {
  const parts = html.split(/(<[^>]+>)/g);
  const segPlain: string[] = [];
  const segStarts: number[] = [];
  let cursor = 0;

  for (let i = 0; i < parts.length; i += 2) {
    const plain = decodeHtmlEntities(parts[i]);
    segPlain.push(plain);
    segStarts.push(cursor);
    cursor += plain.length;
  }

  const fullPlain = segPlain.join('');
  const regex = new RegExp(escapeRegex(term), 'gi');
  const spans: Array<{ start: number; end: number; idx: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = regex.exec(fullPlain)) !== null) {
    if (m[0].length === 0) break;
    spans.push({ start: m.index, end: m.index + m[0].length, idx: spans.length });
  }

  if (spans.length === 0) {
    return { safeHtml: html, matchCount: 0 };
  }

  let spanPtr = 0;
  for (let segIdx = 0; segIdx < segPlain.length; segIdx++) {
    const plain = segPlain[segIdx];
    const segStart = segStarts[segIdx];
    const segEnd = segStart + plain.length;

    while (spanPtr < spans.length && spans[spanPtr].end <= segStart) {
      spanPtr++;
    }
    if (spanPtr >= spans.length || spans[spanPtr].start >= segEnd) {
      continue;
    }

    let out = '';
    let localPos = 0;
    let k = spanPtr;
    while (k < spans.length && spans[k].start < segEnd) {
      const ovStart = Math.max(segStart, spans[k].start) - segStart;
      const ovEnd = Math.min(segEnd, spans[k].end) - segStart;
      if (ovStart > localPos) {
        out += escapeHtml(plain.slice(localPos, ovStart));
      }
      if (ovEnd > ovStart) {
        const isSplitSpan = spans[k].start < segStart || spans[k].end > segEnd;
        const splitAttr = isSplitSpan ? ` data-match-idx="${spans[k].idx}"` : '';
        out += `<mark class="bg-warn-mark text-warn-mark-fg border-b border-warn font-semibold px-0.5 rounded"${splitAttr}>${escapeHtml(plain.slice(ovStart, ovEnd))}</mark>`;
      }
      localPos = Math.max(localPos, ovEnd);
      if (spans[k].end <= segEnd) {
        k++;
      } else {
        break;
      }
    }
    if (localPos < plain.length) {
      out += escapeHtml(plain.slice(localPos));
    }
    parts[segIdx * 2] = out;
  }

  return { safeHtml: parts.join(''), matchCount: spans.length };
}

export const CodeDisplay: React.FC<CodeDisplayProps> = React.memo(({
  chunk,
  onOpenConnectRepo,
  searchTerm = '',
  onMatchCountChange,
  currentMatchIndex = 0,
  hasActiveRepo = false,
  onToggleExplorer,
  isFullFileMode = false,
  fullFileContent = null,
  isLoadingFullFile = false,
  highlightLine = null,
  highlightLineNonce = 0,
}) => {
  const codeContainerRef = useRef<HTMLDivElement | null>(null);
  const showingFullFile = Boolean(isFullFileMode && fullFileContent !== null);
  const rawDisplayCode = showingFullFile ? fullFileContent || '' : chunk?.code || '';
  // Normalize CRLF line endings and drop a single trailing EOF newline to avoid phantom blank lines
  const displayCode = useMemo(
    () => rawDisplayCode.replace(/\r\n?/g, '\n').replace(/\n$/, ''),
    [rawDisplayCode]
  );
  const startLineOffset = showingFullFile ? 1 : chunk?.startLine ?? 1;
  const prismLang = useMemo(() => resolvePrismLanguage(chunk), [chunk]);

  const lines = useMemo(() => {
    if (!chunk) return [];
    return displayCode.split('\n');
  }, [chunk, displayCode]);

  const highlightedHtml = useMemo(() => {
    if (!displayCode) return '';
    try {
      const grammar = Prism.languages[prismLang];
      if (grammar) {
        return Prism.highlight(displayCode, grammar, prismLang);
      }
      return escapeHtml(displayCode);
    } catch (err) {
      console.error('Prism syntax highlighting error:', err);
      return escapeHtml(displayCode);
    }
  }, [displayCode, prismLang]);

  const { safeHtml, matchCount } = useMemo(() => {
    if (!highlightedHtml || !searchTerm || !searchTerm.trim()) {
      return { safeHtml: highlightedHtml, matchCount: 0 };
    }
    try {
      return highlightTermAcrossPrismHtml(highlightedHtml, searchTerm.trim());
    } catch (err) {
      console.error('Code search highlight error:', err);
      return { safeHtml: highlightedHtml, matchCount: 0 };
    }
  }, [highlightedHtml, searchTerm]);

  useEffect(() => {
    onMatchCountChange?.(matchCount);
  }, [matchCount, onMatchCountChange]);

  useEffect(() => {
    if (!codeContainerRef.current) return;
    const marks = codeContainerRef.current.querySelectorAll<HTMLElement>('mark');
    let firstActiveMark: HTMLElement | null = null;
    let ungroupedIdx = 0;
    const seenSplitIds = new Map<string, number>();
    marks.forEach((m) => {
      const mIdxAttr = m.getAttribute('data-match-idx');
      let logicalIdx: number;
      if (mIdxAttr !== null) {
        if (!seenSplitIds.has(mIdxAttr)) {
          seenSplitIds.set(mIdxAttr, ungroupedIdx++);
        }
        logicalIdx = seenSplitIds.get(mIdxAttr)!;
      } else {
        logicalIdx = ungroupedIdx++;
      }
      if (matchCount > 1 && logicalIdx === currentMatchIndex) {
        m.style.outline = '2px solid var(--accent-fg)';
        m.style.outlineOffset = '1px';
      } else {
        m.style.outline = '';
        m.style.outlineOffset = '';
      }
      if (!firstActiveMark && logicalIdx === currentMatchIndex) {
        firstActiveMark = m;
      }
    });
    if (!searchTerm.trim() || matchCount === 0) return;
    if (firstActiveMark && typeof (firstActiveMark as HTMLElement).scrollIntoView === 'function') {
      // Instant scroll on keyboard match-stepping (Enter/Shift+Enter never animates)
      (firstActiveMark as HTMLElement).scrollIntoView({ block: 'center', behavior: 'auto' });
    }
  }, [currentMatchIndex, matchCount, searchTerm]);

  useEffect(() => {
    if (!chunk || !codeContainerRef.current) return;
    const targetLine = highlightLine ?? (showingFullFile ? chunk.startLine : null);
    if (!targetLine) return;
    const targetLineEl = codeContainerRef.current.querySelector<HTMLElement>(
      `[data-line-number="${targetLine}"]`
    );
    if (targetLineEl && typeof targetLineEl.scrollIntoView === 'function') {
      const prefersReducedMotion = Boolean(
        typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)')?.matches
      );
      targetLineEl.scrollIntoView({
        block: 'center',
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
      });
    }
  }, [highlightLine, highlightLineNonce, showingFullFile, chunk?.id, chunk?.startLine]);

  if (!chunk) {
    if (hasActiveRepo) {
      return (
        <div
          data-testid="code-display"
          className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-canvas select-none"
        >
          <div className="w-14 h-14 rounded-2xl bg-panel border border-subtle flex items-center justify-center mb-3 text-ok">
            <FolderOpen size={28} weight="duotone" />
          </div>
          <h3 className="text-sm font-semibold text-ink mb-1 font-sans">
            No definition selected
          </h3>
          <p className="text-xs text-ink-muted max-w-xs mb-5 leading-relaxed">
            Select a source file or symbol from the Files tab, or click a citation card in your answer.
            <span className="sr-only">No AST definition selected</span>
          </p>
          {onToggleExplorer && (
            <button
              type="button"
              data-testid="empty-state-open-explorer-btn"
              onClick={onToggleExplorer}
              className="px-3.5 py-2 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-on-solid text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent emil-press"
            >
              <SidebarSimple size={15} weight="duotone" />
              <span>Open Files</span>
            </button>
          )}
        </div>
      );
    }

    return (
      <div
        data-testid="code-display"
        className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-canvas select-none"
      >
        <div className="w-14 h-14 rounded-2xl bg-panel border border-subtle flex items-center justify-center mb-3 text-accent">
          <FolderOpen size={28} weight="duotone" />
        </div>
        <h3 className="text-sm font-semibold text-ink mb-1 font-sans">
          No code file selected
        </h3>
        <p className="text-xs text-ink-muted max-w-xs mb-5 leading-relaxed">
          No repository connected. Connect a local or GitHub repository to index its functions and classes, or submit a search query in the chat.
          <span className="sr-only">No AST code chunk selected.</span>
        </p>
        {onOpenConnectRepo && (
          <button
            type="button"
            data-testid="empty-state-connect-repo-btn"
            onClick={onOpenConnectRepo}
            className="px-3.5 py-2 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-on-solid text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent emil-press"
          >
            <FolderPlus size={15} weight="duotone" />
            <span>Connect Repository</span>
          </button>
        )}
      </div>
    );
  }

  if (isFullFileMode && isLoadingFullFile) {
    return (
      <div
        data-testid="code-display"
        className="flex-1 flex items-center justify-center p-8 bg-canvas text-xs font-mono text-ink-muted gap-2"
      >
        <CircleNotch size={16} weight="bold" className="animate-spin text-accent" />
        <span>Loading full source file ({chunk.filePath})...</span>
      </div>
    );
  }

  return (
    <div
      ref={codeContainerRef}
      data-testid="code-display"
      className="flex-1 overflow-auto bg-canvas font-mono text-xs sm:text-sm leading-[24px] sm:leading-[24px]"
    >
      <div className="flex min-h-full w-full items-start">
        {/* Aligned Line Numbers Gutter */}
        <div
          data-testid="code-line-numbers"
          className="select-none py-3 px-3.5 text-right text-ink-muted bg-gutter border-r border-subtle sticky left-0 z-10 shrink-0 self-stretch font-mono tabular-nums leading-[24px] sm:leading-[24px]"
        >
          {lines.map((_, index) => {
            const lineNumber = startLineOffset + index;
            const isTargetHighlight = Boolean(highlightLine && lineNumber === highlightLine);
            const isInSymbolRange =
              showingFullFile && lineNumber >= chunk.startLine && lineNumber <= chunk.endLine;
            return (
              <div
                key={index}
                data-testid="line-number"
                data-line-number={lineNumber}
                data-highlighted={isTargetHighlight ? 'true' : undefined}
                className={`h-6 leading-[24px] font-mono ${
                  isTargetHighlight
                    ? 'bg-warn-tint text-warn font-bold pr-1 border-r-2 border-warn'
                    : isInSymbolRange
                    ? 'text-accent font-semibold pr-1 border-r-2 border-accent'
                    : ''
                }`}
              >
                {lineNumber}
              </div>
            );
          })}
        </div>

        {/* Synchronized Code Content Area */}
        <div className="relative py-3 px-4 flex-1 min-w-0 overflow-x-auto bg-canvas text-ink">
          {highlightLine !== null &&
            highlightLine >= startLineOffset &&
            highlightLine < startLineOffset + lines.length && (
              <div
                aria-hidden="true"
                data-testid="code-highlight-line-band"
                className="pointer-events-none absolute left-0 right-0 h-6 bg-accent-tint/35 border-y border-accent-border/40"
                style={{ top: `${12 + (highlightLine - startLineOffset) * 24}px` }}
              />
            )}
          <pre
            className={`relative z-[1] language-${prismLang} !bg-transparent !p-0 !m-0 font-mono leading-[24px] sm:leading-[24px]`}
          >
            <code
              className={`block language-${prismLang} leading-[24px] sm:leading-[24px]`}
              dangerouslySetInnerHTML={{ __html: safeHtml }}
            />
          </pre>
        </div>
      </div>
    </div>
  );
});
