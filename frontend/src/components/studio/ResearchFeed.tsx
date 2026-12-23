import React, { useEffect, useRef, useState, useMemo } from 'react';
import {
  CaretDown,
  Check,
  Clock,
  Code,
  Copy,
  FileCode,
  ListBullets,
  MagnifyingGlass,
  PushPin,
  Stack,
  Stop,
  TerminalWindow,
} from '@phosphor-icons/react';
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
import {
  AgentStatus,
  AstCodeChunk,
  ChatMessage,
  RepoGroup,
  RepositoryItem,
  SearchMatcherMode,
  TurnTraceSnapshot,
  WebLLMLoadingStatus,
} from '../../types';
import { RepoBriefing } from './RepoBriefing';
import { SearchHitCards } from './SearchHitCards';
import { LocalEngineIcon } from '../icons/StudioIcons';
import { stripReasoningThinkTags } from '../../utils/slmCatalog';

const FEED_LANG_ALIASES: Record<string, string> = {
  py: 'python',
  python: 'python',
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
  toml: 'yaml',
  sh: 'bash',
  bash: 'bash',
  shell: 'bash',
  sql: 'sql',
  rs: 'rust',
  rust: 'rust',
  go: 'go',
  golang: 'go',
  java: 'clike',
  c: 'clike',
  cpp: 'clike',
};

export interface ResearchFeedProps {
  messages: ChatMessage[];
  chunks: AstCodeChunk[];
  chunkCacheById?: Record<string, AstCodeChunk>;
  status: AgentStatus;
  streamingTokens?: string;
  explainingMessageId?: string | null;
  activeRepo?: RepositoryItem | null;
  activeGroup?: RepoGroup | null;
  webLLMStatus?: WebLLMLoadingStatus;
  webLLMProgress?: number;
  isWebGPUSupported?: boolean;
  selectedModelLabel?: string;
  traceAvailable?: boolean;
  onSelectChunk: (chunkId: string) => void;
  onSelectChunkLine?: (chunkId: string, lineNumber?: number) => void;
  onSelectPrompt: (query: string, options?: { searchMode?: SearchMatcherMode }) => void;
  onExplainMessage?: (messageId: string) => void;
  onCancel?: () => void;
  onOpenConnectRepo: () => void;
  onDisconnectRepo?: () => void;
  onOpenFiles: () => void;
  onOpenAtlas: () => void;
  onShowOnMap?: (chunkIds: string[]) => void;
  pinnedSourceIds?: ReadonlySet<string>;
  onPinAnswer?: (msg: ChatMessage, queryText?: string) => void;
  onLoadWebLLM?: () => void;
  onOpenModelManager?: () => void;
  onOpenTraceAudit?: (snapshot?: TurnTraceSnapshot) => void;
}

const CodeBlock: React.FC<{ code: string; language?: string }> = React.memo(({
  code,
  language = 'python',
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(code);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }
    } catch {
      // Ignore clipboard failures
    }
  };

  const highlightedHtml = useMemo(() => {
    try {
      const rawKey = (language || 'python').toLowerCase().trim();
      const langKey = FEED_LANG_ALIASES[rawKey] || rawKey;
      const grammar = Prism.languages[langKey] || Prism.languages.python;
      if (grammar) {
        return Prism.highlight(code, grammar, langKey);
      }
    } catch {
      // Fallback
    }
    return null;
  }, [code, language]);

  return (
    <div className="my-3 rounded-xl border border-subtle bg-code overflow-hidden text-xs">
      <div className="flex items-center justify-between px-3 py-1.5 bg-chrome border-b border-subtle text-[11px] font-mono text-ink-muted">
        <span className="font-semibold text-ink-secondary uppercase tracking-wider">
          {language || 'python'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className={`flex items-center gap-1 px-2 py-0.5 rounded border focus:outline-none focus-visible:ring-1 focus-visible:ring-accent cursor-pointer emil-press ${
            copied
              ? 'text-ok bg-ok-tint border-ok-border'
              : 'border-transparent text-ink-secondary hover:text-ink hover:bg-elevated'
          }`}
        >
          {copied ? (
            <>
              <Check size={13} weight="bold" className="text-ok" />
              <span className="text-ok text-[11px]">Copied</span>
            </>
          ) : (
            <>
              <Copy size={13} weight="regular" />
              <span className="text-[11px]">Copy</span>
            </>
          )}
        </button>
      </div>
      <div className="p-3.5 overflow-x-auto font-mono leading-6">
        {highlightedHtml ? (
          <pre className="!bg-transparent !p-0 !m-0 font-mono">
            <code dangerouslySetInnerHTML={{ __html: highlightedHtml }} />
          </pre>
        ) : (
          <pre className="!bg-transparent !p-0 !m-0 font-mono whitespace-pre text-ink">
            <code>{code}</code>
          </pre>
        )}
      </div>
    </div>
  );
});

function renderInlineCodeToken(
  codeText: string,
  key: React.Key,
  symbolMap?: Map<string, string>,
  onSelectChunk?: (chunkId: string) => void,
  isBold = false
) {
  const cleanSymbol = codeText.replace(/\(\)$/, '').trim();
  const matchedChunkId = symbolMap && onSelectChunk ? symbolMap.get(cleanSymbol) : undefined;
  if (matchedChunkId) {
    return (
      <button
        key={key}
        type="button"
        data-testid={`inline-symbol-${matchedChunkId}`}
        onClick={() => onSelectChunk?.(matchedChunkId)}
        className={`bg-accent-tint hover:bg-accent-tint-hover text-accent hover:text-accent-strong border border-accent-border px-1.5 py-0.5 rounded font-mono text-[12px] cursor-pointer transition-colors underline decoration-accent/50 underline-offset-2 ${
          isBold ? 'font-semibold' : ''
        }`}
        title={`Inspect ${cleanSymbol} in Code panel`}
      >
        {codeText}
      </button>
    );
  }
  return (
    <code
      key={key}
      className={`bg-panel text-accent border border-subtle px-1.5 py-0.5 rounded font-mono text-[12px] ${
        isBold ? 'font-semibold' : ''
      }`}
    >
      {codeText}
    </code>
  );
}

function renderFormattedInlineText(
  text: string,
  symbolMap?: Map<string, string>,
  onSelectChunk?: (chunkId: string) => void,
  depth = 0
): React.ReactNode[] {
  const regex = /(\*\*`[^`]+`\*\*|\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`]+`)/g;
  const parts = text.split(regex);

  return parts.map((part, index) => {
    if (part.startsWith('**`') && part.endsWith('`**') && part.length > 6) {
      return renderInlineCodeToken(part.slice(3, -3), index, symbolMap, onSelectChunk, true);
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      const inner = part.slice(2, -2);
      return (
        <strong key={index} className="font-semibold text-ink">
          {depth < 2 && inner.includes('`')
            ? renderFormattedInlineText(inner, symbolMap, onSelectChunk, depth + 1)
            : inner}
        </strong>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={index} className="italic text-ink-secondary">
          {part.slice(1, -1)}
        </em>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return renderInlineCodeToken(part.slice(1, -1), index, symbolMap, onSelectChunk, false);
    }
    return <React.Fragment key={index}>{part}</React.Fragment>;
  });
}

const MarkdownAnswerContent: React.FC<{
  content: string;
  symbolMap?: Map<string, string>;
  onSelectChunk?: (chunkId: string) => void;
}> = React.memo(({ content, symbolMap, onSelectChunk }) => {
  const parts = content.split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-2.5 leading-7 font-sans text-[14.5px] text-ink-secondary max-w-[70ch]">
      {parts.map((part, partIdx) => {
        if (part.startsWith('```') && part.endsWith('```')) {
          const rawLines = part.slice(3, -3).replace(/^\r?\n/, '').split('\n');
          const firstLine = rawLines[0].trim();
          const hasLang = /^[a-zA-Z0-9_-]+$/.test(firstLine);
          const language = hasLang ? firstLine : 'python';
          const code = hasLang ? rawLines.slice(1).join('\n') : rawLines.join('\n');
          return <CodeBlock key={partIdx} code={code} language={language} />;
        }

        const visibleText = part.replace(/<!--[\s\S]*?-->/g, '');
        const lines = visibleText.split(/\r?\n/);
        return (
          <React.Fragment key={partIdx}>
            {lines.map((line, lineIdx) => {
              const trimmed = line.trim();
              if (!trimmed) return <div key={lineIdx} className="h-1" />;
              if (/^---+$/.test(trimmed)) {
                return <hr key={lineIdx} className="border-t border-subtle my-3" />;
              }
              if (trimmed.startsWith('#### ')) {
                return (
                  <h4 key={lineIdx} className="font-semibold text-accent text-xs uppercase tracking-wider mt-4 mb-1">
                    {renderFormattedInlineText(trimmed.slice(5), symbolMap, onSelectChunk)}
                  </h4>
                );
              }
              if (trimmed.startsWith('### ')) {
                return (
                  <h3 key={lineIdx} className="font-semibold text-ink text-base mt-3.5 mb-1">
                    {renderFormattedInlineText(trimmed.slice(4), symbolMap, onSelectChunk)}
                  </h3>
                );
              }
              if (trimmed.startsWith('## ')) {
                return (
                  <h2 key={lineIdx} className="font-semibold text-ink text-lg mt-4 mb-1.5">
                    {renderFormattedInlineText(trimmed.slice(3), symbolMap, onSelectChunk)}
                  </h2>
                );
              }
              if (trimmed.startsWith('> ')) {
                return (
                  <div
                    key={lineIdx}
                    className="px-3 py-2 my-2 rounded-lg bg-panel border border-subtle text-xs text-ink-secondary leading-relaxed"
                  >
                    {renderFormattedInlineText(trimmed.slice(2), symbolMap, onSelectChunk)}
                  </div>
                );
              }
              const orderedMatch = trimmed.match(/^(\d+)\.\s+(.*)$/);
              if (orderedMatch) {
                return (
                  <div key={lineIdx} className="flex items-start gap-2.5 pl-0.5 my-1">
                    <span className="text-accent font-mono text-xs mt-1 select-none shrink-0 tabular-nums">
                      {orderedMatch[1]}.
                    </span>
                    <span className="flex-1">
                      {renderFormattedInlineText(orderedMatch[2], symbolMap, onSelectChunk)}
                    </span>
                  </div>
                );
              }
              if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
                return (
                  <div key={lineIdx} className="flex items-start gap-2.5 pl-0.5 my-1">
                    <span className="text-accent mt-0.5 select-none">&bull;</span>
                    <span className="flex-1">
                      {renderFormattedInlineText(trimmed.slice(2), symbolMap, onSelectChunk)}
                    </span>
                  </div>
                );
              }
              return (
                <p key={lineIdx} className="leading-7">
                  {renderFormattedInlineText(line, symbolMap, onSelectChunk)}
                </p>
              );
            })}
          </React.Fragment>
        );
      })}
    </div>
  );
});

function formatPromptDisplay(rawContent: string): {
  modeBadge: 'Codebase' | 'General' | 'Command';
  displayText: string;
} {
  const trimmed = rawContent.trim();
  if (/^\/(chat|ask-anything)\s+/i.test(trimmed)) {
    return {
      modeBadge: 'General',
      displayText: trimmed.replace(/^\/(chat|ask-anything)\s+/i, ''),
    };
  }
  if (/^\/(search|ask|reposearch)\s+/i.test(trimmed)) {
    return {
      modeBadge: 'Codebase',
      displayText: trimmed.replace(/^\/(search|ask|reposearch)\s+/i, ''),
    };
  }
  if (trimmed.startsWith('/')) {
    return { modeBadge: 'Command', displayText: trimmed };
  }
  return { modeBadge: 'Codebase', displayText: trimmed };
}

export const ResearchFeed: React.FC<ResearchFeedProps> = React.memo(({
  messages,
  chunks,
  chunkCacheById,
  status,
  streamingTokens,
  explainingMessageId = null,
  activeRepo,
  activeGroup,
  webLLMStatus = 'unloaded',
  webLLMProgress = 0,
  isWebGPUSupported = true,
  selectedModelLabel = 'Qwen 1.5B',
  traceAvailable = false,
  onSelectChunk,
  onSelectChunkLine,
  onSelectPrompt,
  onExplainMessage,
  onCancel,
  onOpenConnectRepo,
  onDisconnectRepo,
  onOpenFiles,
  onOpenAtlas,
  onShowOnMap,
  pinnedSourceIds,
  onPinAnswer,
  onLoadWebLLM,
  onOpenModelManager,
  onOpenTraceAudit,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef<boolean>(true);
  const isBusy =
    status.state === 'Thinking' ||
    status.state === 'Searching AST' ||
    status.state === 'Synthesizing';

  const symbolMap = useMemo(() => {
    const map = new Map<string, string>();
    if (chunkCacheById) {
      for (const c of Object.values(chunkCacheById)) {
        if (c?.identifier && c?.id) {
          map.set(c.identifier, c.id);
        }
      }
    }
    for (const c of chunks) {
      map.set(c.identifier, c.id);
    }
    return map;
  }, [chunks, chunkCacheById]);

  const chunkMap = useMemo(() => {
    const map = new Map<string, AstCodeChunk>();
    if (chunkCacheById) {
      for (const c of Object.values(chunkCacheById)) {
        if (c?.id) map.set(c.id, c);
      }
    }
    for (const c of chunks) {
      map.set(c.id, c);
    }
    return map;
  }, [chunks, chunkCacheById]);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    isNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
  };

  useEffect(() => {
    if (!isNearBottomRef.current) return;
    if (typeof bottomRef.current?.scrollIntoView === 'function') {
      const prefersReducedMotion = Boolean(
        typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)')?.matches
      );
      bottomRef.current.scrollIntoView({
        behavior: streamingTokens || prefersReducedMotion ? 'auto' : 'smooth',
      });
    }
  }, [messages.length, isBusy, status.state, streamingTokens]);

  const liveStreamPreview = useMemo(() => {
    if (!streamingTokens) return '';
    return stripReasoningThinkTags(streamingTokens).trim();
  }, [streamingTokens]);

  const showBriefing = !messages.some(
    (m) => m.role === 'user' || (m.id !== 'welcome-msg' && m.synthesisMode !== 'system')
  );

  const visibleMessages = showBriefing ? [] : messages;
  const lastUpgradeEligibleId = useMemo(() => {
    for (let i = visibleMessages.length - 1; i >= 0; i--) {
      const m = visibleMessages[i];
      const isDirectMatcher = m.searchMatcher === 'exact' || m.searchMatcher === 'regex';
      if (
        m.role === 'assistant' &&
        ((m.synthesisMode === 'ast-search' && !isDirectMatcher) ||
          m.synthesisMode === 'no-match' ||
          (m.synthesisMode === 'chat' && !m.modelLabel))
      ) {
        return m.id;
      }
    }
    return null;
  }, [visibleMessages]);

  const handleSelectHit = React.useCallback(
    (chunkId: string, lineNumber?: number) => {
      if (onSelectChunkLine) {
        onSelectChunkLine(chunkId, lineNumber);
      } else {
        onSelectChunk(chunkId);
      }
    },
    [onSelectChunk, onSelectChunkLine]
  );

  return (
    <div
      ref={scrollContainerRef}
      onScroll={handleScroll}
      data-testid="message-list"
      role="log"
      aria-live="polite"
      aria-label="Research conversation"
      className="flex-1 overflow-y-auto px-3 sm:px-6"
    >
      {showBriefing && (
        <RepoBriefing
          activeRepo={activeRepo}
          activeGroup={activeGroup}
          webLLMStatus={webLLMStatus}
          webLLMProgress={webLLMProgress}
          isWebGPUSupported={isWebGPUSupported}
          selectedModelLabel={selectedModelLabel}
          onSelectPrompt={onSelectPrompt}
          onOpenConnectRepo={onOpenConnectRepo}
          onDisconnectRepo={onDisconnectRepo}
          onOpenFiles={onOpenFiles}
          onOpenAtlas={onOpenAtlas}
          onLoadWebLLM={() => onLoadWebLLM?.()}
          onOpenModelManager={onOpenModelManager}
          disabled={isBusy}
        />
      )}

      {(visibleMessages.length > 0 || isBusy) && (
        <div className="w-full max-w-3xl mx-auto py-6 space-y-8">
          {visibleMessages.map((msg) => {
            if (msg.role === 'system') {
              return (
                <div
                  key={msg.id}
                  data-testid="repo-switch-divider"
                  className="flex items-center gap-3 py-1 text-[11px] font-mono text-ink-muted select-none"
                >
                  <div className="flex-1 border-t border-subtle" />
                  <span className="px-2.5 py-0.5 rounded-full bg-panel border border-subtle text-ink-secondary">
                    {renderFormattedInlineText(msg.content)}
                  </span>
                  <div className="flex-1 border-t border-subtle" />
                </div>
              );
            }

            if (msg.role === 'user') {
              const { modeBadge, displayText } = formatPromptDisplay(msg.content);
              return (
                <div
                  key={msg.id}
                  data-testid={`chat-message-${msg.id}`}
                  className="pt-2 border-t border-subtle first:border-t-0 first:pt-0"
                >
                  <div className="flex items-center gap-2 mb-1.5">
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-medium border ${
                        modeBadge === 'General'
                          ? 'bg-ok-tint text-ok border-ok-border'
                          : modeBadge === 'Command'
                          ? 'bg-panel text-ink-secondary border-subtle'
                          : 'bg-accent-tint text-accent border-accent-border'
                      }`}
                    >
                      {modeBadge}
                    </span>
                    <span className="text-[11px] text-ink-muted font-mono tabular-nums">{msg.timestamp}</span>
                  </div>
                  <h2 className="text-lg font-semibold text-ink tracking-tight leading-snug">
                    {displayText}
                  </h2>
                </div>
              );
            }

            const showModeBadge =
              msg.synthesisMode === 'slm' ||
              msg.synthesisMode === 'ast-search' ||
              msg.synthesisMode === 'chat' ||
              msg.synthesisMode === 'no-match';
            const isDirectMatcher =
              msg.searchMatcher === 'exact' || msg.searchMatcher === 'regex';
            const isExplainingThisMsg = explainingMessageId === msg.id;

            return (
              <article
                key={msg.id}
                data-testid={`chat-message-${msg.id}`}
                className="space-y-4"
              >
                {/* Mode Provenance Header */}
                <div className="flex items-center flex-wrap gap-2 text-[11px] text-ink-muted">
                  {msg.synthesisMode === 'slm' && (
                    <span
                      data-testid="message-mode-badge"
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-accent-tint border border-accent-border text-accent font-mono text-[10px]"
                    >
                      <LocalEngineIcon size={12} active className="shrink-0" />
                      <span>
                        {isDirectMatcher
                          ? `${msg.modelLabel ? `${msg.modelLabel} · ` : ''}${
                              msg.searchMatcher === 'exact' ? 'Exact' : 'Regex'
                            } Match Explained`
                          : msg.modelLabel
                          ? `${msg.modelLabel} · AI Answer`
                          : 'AI Answer'}
                      </span>
                    </span>
                  )}
                  {msg.synthesisMode === 'ast-search' && (
                    <span
                      data-testid="message-mode-badge"
                      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border font-mono text-[10px] ${
                        isDirectMatcher
                          ? 'bg-warn-tint border-warn-border text-warn'
                          : 'bg-panel border-subtle text-ink-secondary'
                      }`}
                    >
                      <MagnifyingGlass
                        size={12}
                        weight="duotone"
                        className={isDirectMatcher ? 'text-warn shrink-0' : 'text-accent shrink-0'}
                      />
                      <span>
                        {msg.searchMatcher === 'exact'
                          ? 'Exact Match · Direct Search'
                          : msg.searchMatcher === 'regex'
                          ? 'Regex Match · Direct Search'
                          : 'Code Search'}
                      </span>
                    </span>
                  )}
                  {msg.synthesisMode === 'chat' && (
                    <span
                      data-testid="message-mode-badge"
                      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border font-mono text-[10px] ${
                        msg.modelLabel
                          ? 'bg-ok-tint border-ok-border text-ok'
                          : 'bg-warn-tint border-warn-border text-warn'
                      }`}
                    >
                      <LocalEngineIcon size={12} active={Boolean(msg.modelLabel)} className="shrink-0" />
                      <span>
                        {msg.modelLabel ? `${msg.modelLabel} · General Chat` : 'General Chat · SLM Required'}
                      </span>
                    </span>
                  )}
                  {msg.synthesisMode === 'no-match' && (
                    <span
                      data-testid="message-mode-badge"
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-panel border border-subtle text-ink-secondary font-mono text-[10px]"
                    >
                      <MagnifyingGlass size={12} weight="regular" className="text-ink-muted shrink-0" />
                      <span>No Matches</span>
                    </span>
                  )}
                  {!showModeBadge && (
                    <span className="text-[11px] font-medium text-ink-muted">
                      {msg.cancelled ? 'Stopped' : 'System'}
                    </span>
                  )}
                  {msg.appliedOperators &&
                    Object.entries(msg.appliedOperators)
                      .filter(([, val]) => val !== null && val !== undefined && (!Array.isArray(val) || val.length > 0))
                      .map(([key, val]) => (
                        <span
                          key={key}
                          data-testid={`applied-op-${key}`}
                          className="px-1.5 py-0.5 rounded bg-canvas border border-subtle font-mono text-[10px] text-ink-secondary"
                        >
                          {key}: {Array.isArray(val) ? val.join(',') : String(val)}
                        </span>
                      ))}
                </div>

                {msg.regexError && (
                  <div
                    data-testid="regex-error-banner"
                    role="alert"
                    className="px-3 py-2 rounded-xl bg-danger-tint border border-danger-border text-xs text-danger font-mono"
                  >
                    Invalid regex: {msg.regexError}
                  </div>
                )}

                {/* Ranked Search Hit Cards (kept on top for AST Search and Direct Exact/Regex even after Explain) */}
                {msg.searchHits &&
                  msg.searchHits.length > 0 &&
                  (msg.synthesisMode === 'ast-search' || isDirectMatcher) && (
                    <SearchHitCards
                      hits={msg.searchHits}
                      matcher={msg.searchMatcher}
                      scope={msg.searchScope}
                      groupName={msg.searchGroupName}
                      onSelectHit={handleSelectHit}
                    />
                  )}

                {/* In-Place Live AI Explanation Stream (anchored directly below SearchHitCards where user clicked) */}
                {isExplainingThisMsg && (
                  <div
                    data-testid="inline-explain-stream"
                    role="status"
                    aria-live="polite"
                    className="rounded-xl bg-panel border border-accent-border p-3.5 space-y-2.5 emil-hit-header"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="flex items-center gap-1" aria-hidden="true">
                          <span className="w-1.5 h-1.5 rounded-full bg-accent emil-dot" />
                          <span className="w-1.5 h-1.5 rounded-full bg-accent emil-dot emil-dot-2" />
                          <span className="w-1.5 h-1.5 rounded-full bg-accent emil-dot emil-dot-3" />
                        </div>
                        <span className="text-xs font-medium text-accent truncate">
                          Explaining {msg.searchHits?.length ?? 0} matches with {selectedModelLabel}…
                        </span>
                      </div>
                      {onCancel && (
                        <button
                          type="button"
                          onClick={onCancel}
                          className="px-2 py-0.5 rounded-md bg-danger-tint hover:bg-danger-solid text-danger hover:text-on-solid border border-danger-border text-[11px] font-medium flex items-center gap-1 cursor-pointer shrink-0 transition-colors emil-press"
                        >
                          <Stop size={11} weight="fill" />
                          <span>Stop</span>
                        </button>
                      )}
                    </div>
                    {liveStreamPreview && (
                      <div className="pt-2 border-t border-subtle">
                        <MarkdownAnswerContent
                          content={liveStreamPreview}
                          symbolMap={symbolMap}
                          onSelectChunk={onSelectChunk}
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* On-Demand AI Explanation Action Strip for Direct Exact/Regex or Pre-Loaded Hybrid Search Results */}
                {msg.synthesisMode === 'ast-search' &&
                  msg.searchHits &&
                  msg.searchHits.length > 0 &&
                  !isExplainingThisMsg &&
                  (isDirectMatcher || webLLMStatus === 'ready') && (
                    <div
                      data-testid="direct-search-explain-bar"
                      className="px-3 py-2 rounded-xl bg-panel border border-subtle flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted emil-hit-header"
                    >
                      <span>
                        {isDirectMatcher
                          ? webLLMStatus === 'loading'
                            ? `Direct ${msg.searchMatcher} match · Loading ${selectedModelLabel} (${Math.min(100, Math.max(0, Math.round(webLLMProgress ?? 0)))}%)…`
                            : `Direct ${msg.searchMatcher} search · AI bypassed`
                          : `Direct code search matches · ${selectedModelLabel} is ready`}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {webLLMStatus === 'ready' && onExplainMessage ? (
                          <button
                            type="button"
                            data-testid="explain-matches-btn"
                            disabled={isBusy}
                            onClick={() => onExplainMessage(msg.id)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-accent-tint hover:bg-accent-tint-hover border border-accent-border text-accent hover:text-accent-strong font-mono text-[11px] cursor-pointer disabled:opacity-50 transition-colors emil-press"
                          >
                            <LocalEngineIcon size={13} active className="shrink-0" />
                            <span>Explain matches with AI</span>
                          </button>
                        ) : webLLMStatus === 'unloaded' ? (
                          <>
                            {isWebGPUSupported && onLoadWebLLM && (
                              <button
                                type="button"
                                data-testid="explain-load-slm-btn"
                                onClick={onLoadWebLLM}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-canvas hover:bg-elevated border border-subtle hover:border-accent-border text-ink-secondary hover:text-accent font-mono text-[11px] cursor-pointer transition-colors emil-press"
                              >
                                <LocalEngineIcon size={13} className="shrink-0" />
                                <span>Load {selectedModelLabel} to explain</span>
                              </button>
                            )}
                            {onOpenModelManager && (
                              <button
                                type="button"
                                data-testid="explain-connect-external-llm-btn"
                                onClick={onOpenModelManager}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-canvas hover:bg-elevated border border-subtle hover:border-strong text-ink-secondary hover:text-ink font-mono text-[11px] cursor-pointer transition-colors"
                              >
                                <span>Ollama / API</span>
                              </button>
                            )}
                          </>
                        ) : null}
                      </div>
                    </div>
                  )}

                {/* Source Evidence Cards */}
                {(!msg.searchHits || msg.searchHits.length === 0) &&
                  msg.citedChunks &&
                  msg.citedChunks.length > 0 && (
                    <div data-testid="source-evidence-strip" className="space-y-1.5">
                      <div className="text-xs font-medium text-ink-muted flex items-center gap-1.5">
                        <Code size={14} weight="duotone" className="text-accent" />
                        <span>Sources ({msg.citedChunks.length})</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {msg.citedChunks.map((chunkId) => {
                          const chunk = chunkMap.get(chunkId);
                          const identLabel = chunk
                            ? chunk.identifier
                            : chunkId.includes(':')
                            ? chunkId.split(':')[1] || chunkId
                            : chunkId;
                          const fileLabel = chunk
                            ? chunk.fileName
                            : chunkId.includes(':')
                            ? chunkId.split(':')[0]
                            : '';
                          const rangeLabel = chunk ? `L${chunk.startLine}–${chunk.endLine}` : '';

                          return (
                            <button
                              key={chunkId}
                              type="button"
                              data-testid={`chunk-citation-${chunkId}`}
                              onClick={() => onSelectChunk(chunkId)}
                              className="group text-left px-3 py-2 rounded-xl bg-panel hover:bg-elevated border border-subtle hover:border-accent-border transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent emil-press flex items-center justify-between gap-2 min-w-0"
                              title={`Open ${identLabel} in Code panel`}
                            >
                              <div className="min-w-0">
                                <div className="font-mono text-xs font-semibold text-accent group-hover:text-accent-strong truncate">
                                  {identLabel}
                                </div>
                                {fileLabel && (
                                  <div className="text-[11px] font-mono text-ink-muted truncate mt-0.5">
                                    {fileLabel}
                                    {rangeLabel ? ` · ${rangeLabel}` : ''}
                                  </div>
                                )}
                              </div>
                              <FileCode
                                size={15}
                                weight="regular"
                                className="text-ink-muted group-hover:text-accent shrink-0 transition-colors"
                              />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                {/* Answer Body */}
                {msg.synthesisMode === 'ast-search' &&
                msg.searchHits &&
                msg.searchHits.length > 0 ? (
                  !isDirectMatcher ? (
                    <details
                      data-testid="ast-summary-details"
                      className="rounded-xl bg-panel border border-subtle px-3 py-2 text-xs"
                    >
                      <summary className="cursor-pointer text-ink-muted hover:text-ink select-none flex items-center justify-between list-none">
                        <span>Text summary</span>
                        <CaretDown size={13} weight="bold" className="disclosure-chevron text-ink-muted transition-transform duration-150" />
                      </summary>
                      <div className="mt-2 pt-2 border-t border-subtle">
                        <MarkdownAnswerContent
                          content={msg.content}
                          symbolMap={symbolMap}
                          onSelectChunk={onSelectChunk}
                        />
                      </div>
                    </details>
                  ) : null
                ) : isDirectMatcher && msg.synthesisMode === 'slm' && msg.searchHits && msg.searchHits.length > 0 ? (
                  <div
                    data-testid="direct-search-ai-explanation"
                    className="rounded-xl bg-panel border border-accent-border/70 p-3.5 space-y-2 emil-hit-header"
                  >
                    <div className="flex items-center gap-1.5 text-[11px] font-mono text-accent pb-2 border-b border-subtle">
                      <LocalEngineIcon size={13} active className="shrink-0" />
                      <span>
                        AI Explanation{msg.modelLabel ? ` · ${msg.modelLabel}` : ''}
                      </span>
                    </div>
                    <MarkdownAnswerContent
                      content={msg.content}
                      symbolMap={symbolMap}
                      onSelectChunk={onSelectChunk}
                    />
                  </div>
                ) : (
                  <MarkdownAnswerContent
                    content={msg.content}
                    symbolMap={symbolMap}
                    onSelectChunk={onSelectChunk}
                  />
                )}

                {/* Supporting Ranked Search Hit Cards for Hybrid SLM RAG */}
                {msg.searchHits &&
                  msg.searchHits.length > 0 &&
                  msg.synthesisMode !== 'ast-search' &&
                  !isDirectMatcher && (
                    <SearchHitCards
                      hits={msg.searchHits}
                      matcher={msg.searchMatcher}
                      scope={msg.searchScope}
                      groupName={msg.searchGroupName}
                      onSelectHit={handleSelectHit}
                    />
                  )}

                {/* Optional Reasoning Steps Accordion */}
                {msg.thoughts && msg.thoughts.length > 0 && (
                  <details
                    data-testid="thought-accordion"
                    className="rounded-xl bg-panel border border-subtle text-xs px-3 py-2"
                  >
                    <summary className="cursor-pointer text-ink-secondary hover:text-ink font-sans text-xs flex items-center justify-between select-none focus:outline-none focus-visible:ring-1 focus-visible:ring-accent rounded list-none">
                      <span className="flex items-center gap-1.5">
                        <ListBullets size={14} weight="duotone" className="text-accent" />
                        <span>Reasoning Steps ({msg.thoughts.length})</span>
                      </span>
                      <CaretDown size={13} weight="bold" className="disclosure-chevron text-ink-muted transition-transform duration-150" />
                    </summary>
                    <ul className="mt-2 space-y-1 list-disc list-inside text-ink-muted pl-1 text-xs">
                      {msg.thoughts.map((th, i) => (
                        <li key={i}>{th}</li>
                      ))}
                    </ul>
                  </details>
                )}

                {/* Explicit Mode Reminder & 1-Click SLM Load Strip */}
                {msg.id === lastUpgradeEligibleId &&
                  webLLMStatus === 'unloaded' &&
                  onLoadWebLLM && (
                    <div
                      data-testid="ast-search-upgrade-bar"
                      className="px-3 py-2 rounded-xl bg-panel border border-subtle flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted"
                    >
                      <span>
                        {msg.synthesisMode === 'no-match'
                          ? 'Local AI model not loaded — load one or connect Ollama for AI explanations'
                          : 'Local AI model not loaded — showing direct code search matches'}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {isWebGPUSupported && (
                          <button
                            type="button"
                            data-testid="inline-load-slm-btn"
                            onClick={onLoadWebLLM}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-accent-tint hover:bg-accent-tint-hover border border-accent-border text-accent hover:text-accent-strong font-mono text-[11px] cursor-pointer transition-colors emil-press"
                          >
                            <LocalEngineIcon size={13} active className="shrink-0" />
                            <span>Load {selectedModelLabel}</span>
                          </button>
                        )}
                        {onOpenModelManager && (
                          <button
                            type="button"
                            data-testid="inline-connect-external-llm-btn"
                            onClick={onOpenModelManager}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-canvas hover:bg-elevated border border-subtle hover:border-strong text-ink-secondary hover:text-ink font-mono text-[11px] cursor-pointer transition-colors"
                          >
                            <span>Ollama / API</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                {msg.synthesisMode === 'no-match' && webLLMStatus === 'ready' && (
                  <div
                    data-testid="no-match-slm-skipped-note"
                    className="px-3 py-2 rounded-xl bg-panel border border-subtle text-xs text-ink-muted"
                  >
                    0 matching code definitions found, so{' '}
                    <span className="font-mono text-accent">{selectedModelLabel}</span> was not called to avoid hallucinations. Try a symbol name, switch to{' '}
                    <strong className="text-ink">Exact</strong> search in Options, or run{' '}
                    <code className="font-mono text-accent">/overview</code>.
                  </div>
                )}

                {/* Quiet Execution Metadata Footer */}
                {msg.metrics && (msg.metrics.latencyMs > 0 || (msg.metrics.astNodesSearched ?? 0) > 0) && (
                  <div className="flex items-center flex-wrap gap-3 text-[11px] font-mono text-ink-muted pt-1">
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <Clock size={12} weight="regular" />
                      <span>{(msg.metrics.latencyMs / 1000).toFixed(1)}s</span>
                    </span>
                    {(!msg.searchHits || msg.searchHits.length === 0) &&
                      (msg.metrics.astNodesSearched ?? 0) > 0 && (
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Stack size={12} weight="regular" />
                          <span>{msg.metrics.astNodesSearched} matches</span>
                        </span>
                      )}
                    {msg.citedChunks && msg.citedChunks.length > 0 && onShowOnMap && (
                      <button
                        type="button"
                        data-testid="show-citations-on-map-btn"
                        onClick={() => onShowOnMap(msg.citedChunks!)}
                        className="inline-flex items-center gap-1 text-ink-muted hover:text-accent transition-colors cursor-pointer focus:outline-none focus-visible:underline"
                        title="Highlight cited files and call paths on the 2D Map"
                      >
                        <Code size={12} weight="duotone" />
                        <span>Show on Map ({msg.citedChunks.length})</span>
                      </button>
                    )}
                    {onPinAnswer &&
                      msg.id !== 'welcome-msg' &&
                      msg.synthesisMode !== 'system' &&
                      !msg.cancelled && (() => {
                        const isMsgPinned = pinnedSourceIds?.has(msg.id) ?? false;
                        return (
                          <button
                            type="button"
                            data-testid={`pin-answer-note-btn-${msg.id}`}
                            aria-pressed={isMsgPinned}
                            onClick={() => onPinAnswer(msg, msg.searchQuery)}
                            className={`inline-flex items-center gap-1 transition-colors cursor-pointer focus:outline-none focus-visible:underline ${
                              isMsgPinned ? 'text-accent font-semibold' : 'text-ink-muted hover:text-accent'
                            }`}
                            title={
                              isMsgPinned
                                ? 'Remove this answer from your exportable Context Pack'
                                : 'Add this answer and its verified file citations to your exportable Context Pack'
                            }
                          >
                            <PushPin size={12} weight={isMsgPinned ? 'fill' : 'regular'} />
                            <span>{isMsgPinned ? 'In Pack' : 'Add to Pack'}</span>
                          </button>
                        );
                      })()}
                    {((msg.traceSnapshot && onOpenTraceAudit) ||
                      (traceAvailable &&
                        onOpenTraceAudit &&
                        msg.id !== 'welcome-msg' &&
                        msg.synthesisMode !== 'chat' &&
                        msg.synthesisMode !== 'system')) && (
                      <button
                        type="button"
                        data-testid="open-trace-audit-btn"
                        onClick={() => onOpenTraceAudit(msg.traceSnapshot)}
                        className="inline-flex items-center gap-1 text-ink-muted hover:text-accent transition-colors cursor-pointer focus:outline-none focus-visible:underline"
                      >
                        <TerminalWindow size={12} weight="regular" />
                        <span>Audit Trace</span>
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}

          {/* Inline In-Flight Progress Indicator (120ms CSS reveal debounce prevents sub-100ms Exact/Regex flash) */}
          {isBusy && !explainingMessageId && (
            <div
              data-testid="studio-progress-status"
              role="status"
              aria-live="polite"
              style={liveStreamPreview ? { animationDelay: '0ms' } : undefined}
              className="rounded-xl bg-panel border border-accent-border p-4 space-y-3 emil-busy-reveal"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex items-center gap-1" aria-hidden="true">
                    <span className="w-1.5 h-1.5 rounded-full bg-accent emil-dot" />
                    <span className="w-1.5 h-1.5 rounded-full bg-accent emil-dot emil-dot-2" />
                    <span className="w-1.5 h-1.5 rounded-full bg-accent emil-dot emil-dot-3" />
                  </div>
                  <span className="text-xs font-semibold text-accent">{status.state}</span>
                  <span className="text-xs text-ink-muted truncate">
                    {status.currentStepMessage}
                  </span>
                </div>
                {onCancel && (
                  <button
                    type="button"
                    onClick={onCancel}
                    className="px-2 py-1 rounded-md bg-danger-tint hover:bg-danger-solid text-danger hover:text-on-solid border border-danger-border text-[11px] font-medium flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
                  >
                    <Stop size={11} weight="fill" />
                    <span>Stop</span>
                  </button>
                )}
              </div>

              {liveStreamPreview ? (
                <div
                  data-testid="live-streaming-preview"
                  className="pt-2 border-t border-subtle text-sm text-ink-secondary leading-relaxed"
                >
                  <MarkdownAnswerContent
                    content={liveStreamPreview}
                    symbolMap={symbolMap}
                    onSelectChunk={onSelectChunk}
                  />
                </div>
              ) : (
                <div className="space-y-2" aria-hidden="true">
                  <div className="h-2.5 w-3/4 rounded bg-elevated" />
                  <div className="h-2.5 w-1/2 rounded bg-elevated/70" />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div ref={bottomRef} />
    </div>
  );
});
