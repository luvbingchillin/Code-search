import React, { useEffect, useRef, useState, useMemo } from 'react';
import {
  Copy,
  Check,
  Code2,
  ChevronDown,
  Cpu,
  Search,
  Square,
  Clock,
  Layers,
  Terminal,
  Sparkles,
  FileCode2,
} from 'lucide-react';
import Prism from 'prismjs';
import 'prismjs/components/prism-python';
import 'prismjs/components/prism-javascript';
import 'prismjs/components/prism-typescript';
import 'prismjs/components/prism-json';
import {
  AgentStatus,
  AstCodeChunk,
  ChatMessage,
  RepoGroup,
  RepositoryItem,
  WebLLMLoadingStatus,
} from '../../types';
import { RepoBriefing } from './RepoBriefing';
import { SearchHitCards } from './SearchHitCards';

export interface ResearchFeedProps {
  messages: ChatMessage[];
  chunks: AstCodeChunk[];
  status: AgentStatus;
  streamingTokens?: string;
  activeRepo?: RepositoryItem | null;
  activeGroup?: RepoGroup | null;
  webLLMStatus?: WebLLMLoadingStatus;
  selectedModelLabel?: string;
  traceAvailable?: boolean;
  onSelectChunk: (chunkId: string) => void;
  onSelectChunkLine?: (chunkId: string, lineNumber?: number) => void;
  onSelectPrompt: (query: string) => void;
  onCancel?: () => void;
  onOpenConnectRepo: () => void;
  onOpenFiles: () => void;
  onOpenAtlas: () => void;
  onLoadWebLLM?: () => void;
  onOpenTraceAudit?: () => void;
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
      const langKey = (language || 'python').toLowerCase();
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
    <div className="my-3 rounded-xl border border-slate-800 bg-[#05080f] overflow-hidden text-xs">
      <div className="flex items-center justify-between px-3 py-1.5 bg-[#090d16] border-b border-slate-800/80 text-[11px] font-mono text-slate-400">
        <span className="font-semibold text-slate-300 uppercase tracking-wider">
          {language || 'python'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className={`flex items-center space-x-1 transition-all px-2 py-0.5 rounded focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-400 cursor-pointer emil-press ${
            copied
              ? 'text-emerald-300 bg-emerald-950/80 border border-emerald-500/60 emil-spring-pop'
              : 'text-slate-300 hover:text-white hover:bg-slate-800'
          }`}
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-400" />
              <span className="text-emerald-400 text-[11px]">Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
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
          <pre className="!bg-transparent !p-0 !m-0 font-mono whitespace-pre text-slate-100">
            <code>{code}</code>
          </pre>
        )}
      </div>
    </div>
  );
});

function renderFormattedInlineText(
  text: string,
  symbolMap?: Map<string, string>,
  onSelectChunk?: (chunkId: string) => void
) {
  const regex = /(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`]+`)/g;
  const parts = text.split(regex);

  return parts.map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={index} className="font-semibold text-slate-100">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={index} className="italic text-slate-300">
          {part.slice(1, -1)}
        </em>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      const codeText = part.slice(1, -1);
      const cleanSymbol = codeText.replace(/\(\)$/, '').trim();
      const matchedChunkId = symbolMap && onSelectChunk ? symbolMap.get(cleanSymbol) : undefined;
      if (matchedChunkId) {
        return (
          <button
            key={index}
            type="button"
            data-testid={`inline-symbol-${matchedChunkId}`}
            onClick={() => onSelectChunk?.(matchedChunkId)}
            className="bg-sky-950/60 hover:bg-sky-900/70 text-sky-300 hover:text-sky-100 border border-sky-500/35 hover:border-sky-400 px-1.5 py-0.2 rounded font-mono text-[12px] cursor-pointer transition-colors underline decoration-sky-400/50 underline-offset-2"
            title={`Inspect ${cleanSymbol} in Evidence Inspector`}
          >
            {codeText}
          </button>
        );
      }
      return (
        <code
          key={index}
          className="bg-[#0c111d] text-sky-300 border border-slate-800 px-1.5 py-0.2 rounded font-mono text-[12px]"
        >
          {codeText}
        </code>
      );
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
    <div className="space-y-2.5 leading-7 font-sans text-[14.5px] text-slate-200 max-w-[68ch]">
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
                return <hr key={lineIdx} className="border-t border-slate-800/80 my-3" />;
              }
              if (trimmed.startsWith('#### ')) {
                return (
                  <h4 key={lineIdx} className="font-semibold text-sky-300 text-xs uppercase tracking-wider mt-4 mb-1">
                    {renderFormattedInlineText(trimmed.slice(5), symbolMap, onSelectChunk)}
                  </h4>
                );
              }
              if (trimmed.startsWith('### ')) {
                return (
                  <h3 key={lineIdx} className="font-semibold text-slate-100 text-base mt-3.5 mb-1">
                    {renderFormattedInlineText(trimmed.slice(4), symbolMap, onSelectChunk)}
                  </h3>
                );
              }
              if (trimmed.startsWith('## ')) {
                return (
                  <h2 key={lineIdx} className="font-semibold text-slate-100 text-lg mt-4 mb-1.5">
                    {renderFormattedInlineText(trimmed.slice(3), symbolMap, onSelectChunk)}
                  </h2>
                );
              }
              if (trimmed.startsWith('> ')) {
                return (
                  <div
                    key={lineIdx}
                    className="px-3 py-2 my-2 rounded-lg bg-[#0c111d] border border-slate-800/90 text-xs text-slate-300 leading-relaxed"
                  >
                    {renderFormattedInlineText(trimmed.slice(2), symbolMap, onSelectChunk)}
                  </div>
                );
              }
              const orderedMatch = trimmed.match(/^(\d+)\.\s+(.*)$/);
              if (orderedMatch) {
                return (
                  <div key={lineIdx} className="flex items-start space-x-2.5 pl-0.5 my-1">
                    <span className="text-sky-400 font-mono text-xs mt-1 select-none shrink-0">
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
                  <div key={lineIdx} className="flex items-start space-x-2.5 pl-0.5 my-1">
                    <span className="text-sky-400 mt-0.5 select-none">&bull;</span>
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
  status,
  streamingTokens: _streamingTokens,
  activeRepo,
  activeGroup,
  webLLMStatus = 'unloaded',
  selectedModelLabel = 'Qwen 1.5B',
  traceAvailable = false,
  onSelectChunk,
  onSelectChunkLine,
  onSelectPrompt,
  onCancel,
  onOpenConnectRepo,
  onOpenFiles,
  onOpenAtlas,
  onLoadWebLLM,
  onOpenTraceAudit,
}) => {
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const isBusy =
    status.state === 'Thinking' ||
    status.state === 'Searching AST' ||
    status.state === 'Synthesizing';

  const symbolMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of chunks) {
      map.set(c.identifier, c.id);
    }
    return map;
  }, [chunks]);

  const chunkMap = useMemo(() => {
    const map = new Map<string, AstCodeChunk>();
    for (const c of chunks) {
      map.set(c.id, c);
    }
    return map;
  }, [chunks]);

  useEffect(() => {
    if (typeof bottomRef.current?.scrollIntoView === 'function') {
      bottomRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, isBusy, status.state]);

  const showBriefing = !messages.some(
    (m) => m.role === 'user' || (m.id !== 'welcome-msg' && m.synthesisMode !== 'system')
  );

  const visibleMessages = showBriefing ? [] : messages;
  const lastUpgradeEligibleId = useMemo(() => {
    for (let i = visibleMessages.length - 1; i >= 0; i--) {
      const m = visibleMessages[i];
      if (
        m.role === 'assistant' &&
        (m.synthesisMode === 'ast-search' ||
          m.synthesisMode === 'no-match' ||
          (m.synthesisMode === 'chat' && !m.modelLabel))
      ) {
        return m.id;
      }
    }
    return null;
  }, [visibleMessages]);
  const hasSearchHits = visibleMessages.some(
    (m) => Array.isArray(m.searchHits) && m.searchHits.length > 0
  );

  const handleSelectHit = (chunkId: string, lineNumber?: number) => {
    if (onSelectChunkLine) {
      onSelectChunkLine(chunkId, lineNumber);
    } else {
      onSelectChunk(chunkId);
    }
  };

  return (
    <div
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
          selectedModelLabel={selectedModelLabel}
          onSelectPrompt={onSelectPrompt}
          onOpenConnectRepo={onOpenConnectRepo}
          onOpenFiles={onOpenFiles}
          onOpenAtlas={onOpenAtlas}
          onLoadWebLLM={() => onLoadWebLLM?.()}
          disabled={isBusy}
        />
      )}

      {(visibleMessages.length > 0 || isBusy) && (
        <div
          className={`w-full ${
            hasSearchHits ? 'max-w-4xl' : 'max-w-[68ch]'
          } mx-auto py-6 space-y-8`}
        >
          {visibleMessages.map((msg) => {
            if (msg.role === 'user') {
              const { modeBadge, displayText } = formatPromptDisplay(msg.content);
              return (
                <div
                  key={msg.id}
                  data-testid={`chat-message-${msg.id}`}
                  className="pt-2 border-t border-slate-800/70 first:border-t-0 first:pt-0"
                >
                  <div className="flex items-center gap-2 mb-1.5">
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-medium border ${
                        modeBadge === 'General'
                          ? 'bg-emerald-950/60 text-emerald-300 border-emerald-500/40'
                          : modeBadge === 'Command'
                          ? 'bg-slate-900 text-slate-300 border-slate-700'
                          : 'bg-sky-950/60 text-sky-300 border-sky-500/40'
                      }`}
                    >
                      {modeBadge}
                    </span>
                    <span className="text-[11px] text-slate-400 font-mono">{msg.timestamp}</span>
                  </div>
                  <h2 className="text-lg font-semibold text-slate-100 tracking-tight leading-snug">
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

            return (
              <article
                key={msg.id}
                data-testid={`chat-message-${msg.id}`}
                className="space-y-4"
              >
                {/* Mode Provenance Header */}
                <div className="flex items-center flex-wrap gap-2 text-[11px] text-slate-400">
                  {msg.synthesisMode === 'slm' && (
                    <span
                      data-testid="message-mode-badge"
                      className="inline-flex items-center space-x-1.5 px-2 py-0.5 rounded-md bg-sky-950/60 border border-sky-500/40 text-sky-300 font-mono text-[10px]"
                    >
                      <Cpu className="w-3 h-3 shrink-0" />
                      <span>{msg.modelLabel ? `${msg.modelLabel} · Codebase RAG` : 'Codebase RAG'}</span>
                    </span>
                  )}
                  {msg.synthesisMode === 'ast-search' && (
                    <span
                      data-testid="message-mode-badge"
                      className="inline-flex items-center space-x-1.5 px-2 py-0.5 rounded-md bg-[#0c111d] border border-slate-700/80 text-slate-300 font-mono text-[10px]"
                    >
                      <Search className="w-3 h-3 text-sky-400 shrink-0" />
                      <span>Codebase AST · No SLM</span>
                    </span>
                  )}
                  {msg.synthesisMode === 'chat' && (
                    <span
                      data-testid="message-mode-badge"
                      className={`inline-flex items-center space-x-1.5 px-2 py-0.5 rounded-md border font-mono text-[10px] ${
                        msg.modelLabel
                          ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300'
                          : 'bg-amber-950/50 border-amber-500/40 text-amber-300'
                      }`}
                    >
                      <Cpu className="w-3 h-3 shrink-0" />
                      <span>
                        {msg.modelLabel ? `${msg.modelLabel} · General Chat` : 'General Chat · SLM Required'}
                      </span>
                    </span>
                  )}
                  {msg.synthesisMode === 'no-match' && (
                    <span
                      data-testid="message-mode-badge"
                      className="inline-flex items-center space-x-1.5 px-2 py-0.5 rounded-md bg-[#0c111d] border border-slate-700/80 text-slate-300 font-mono text-[10px]"
                    >
                      <Search className="w-3 h-3 text-slate-400 shrink-0" />
                      <span>Codebase AST · No Match</span>
                    </span>
                  )}
                  {!showModeBadge && (
                    <span className="text-[11px] font-medium text-slate-400">System</span>
                  )}
                </div>

                {/* Ranked Search Hit Cards (for ast-search, prioritize scannable hits above summary) */}
                {msg.searchHits &&
                  msg.searchHits.length > 0 &&
                  msg.synthesisMode === 'ast-search' && (
                    <SearchHitCards
                      hits={msg.searchHits}
                      matcher={msg.searchMatcher}
                      scope={msg.searchScope}
                      groupName={msg.searchGroupName}
                      onSelectHit={handleSelectHit}
                    />
                  )}

                {/* Source Evidence Cards (when searchHits are absent, e.g. manifest/cited-only replies) */}
                {(!msg.searchHits || msg.searchHits.length === 0) &&
                  msg.citedChunks &&
                  msg.citedChunks.length > 0 && (
                  <div data-testid="source-evidence-strip" className="space-y-1.5 max-w-[68ch]">
                    <div className="text-xs font-medium text-slate-400 flex items-center space-x-1.5">
                      <Code2 className="w-3.5 h-3.5 text-sky-400" />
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
                            className="group text-left px-3 py-2 rounded-xl bg-[#0c111d] hover:bg-[#121929] border border-slate-800/90 hover:border-sky-500/50 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 emil-press flex items-center justify-between gap-2 min-w-0"
                            title={`Open ${identLabel} in Evidence Inspector`}
                          >
                            <div className="min-w-0">
                              <div className="font-mono text-xs font-semibold text-sky-300 group-hover:text-sky-200 truncate">
                                {identLabel}
                              </div>
                              {fileLabel && (
                                <div className="text-[11px] font-mono text-slate-400 truncate mt-0.5">
                                  {fileLabel}
                                  {rangeLabel ? ` · ${rangeLabel}` : ''}
                                </div>
                              )}
                            </div>
                            <FileCode2 className="w-3.5 h-3.5 text-slate-400 group-hover:text-sky-400 shrink-0 transition-colors" />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Answer Body (collapse redundant deterministic text list when SearchHitCards are already shown) */}
                {msg.synthesisMode === 'ast-search' &&
                msg.searchHits &&
                msg.searchHits.length > 0 ? (
                  <details
                    data-testid="ast-summary-details"
                    className="rounded-xl bg-[#0c111d] border border-slate-800/70 px-3 py-2 text-xs max-w-[68ch]"
                  >
                    <summary className="cursor-pointer text-slate-400 hover:text-slate-200 select-none flex items-center justify-between">
                      <span>Text summary</span>
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                    </summary>
                    <div className="mt-2 pt-2 border-t border-slate-800/70">
                      <MarkdownAnswerContent
                        content={msg.content}
                        symbolMap={symbolMap}
                        onSelectChunk={onSelectChunk}
                      />
                    </div>
                  </details>
                ) : (
                  <div className="max-w-[68ch]">
                    <MarkdownAnswerContent
                      content={msg.content}
                      symbolMap={symbolMap}
                      onSelectChunk={onSelectChunk}
                    />
                  </div>
                )}

                {/* Ranked Search Hit Cards (for hybrid SLM RAG, display supporting hits below AI answer) */}
                {msg.searchHits &&
                  msg.searchHits.length > 0 &&
                  msg.synthesisMode !== 'ast-search' && (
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
                    className="rounded-xl bg-[#0c111d] border border-slate-800/80 text-xs px-3 py-2"
                  >
                    <summary className="cursor-pointer text-slate-300 hover:text-white font-sans text-xs flex items-center justify-between select-none focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-400 rounded">
                      <span className="flex items-center space-x-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-sky-400" />
                        <span>Reasoning Steps ({msg.thoughts.length})</span>
                      </span>
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                    </summary>
                    <ul className="mt-2 space-y-1 list-disc list-inside text-slate-400 pl-1 text-xs">
                      {msg.thoughts.map((th, i) => (
                        <li key={i}>{th}</li>
                      ))}
                    </ul>
                  </details>
                )}

                {/* Explicit Mode Reminder & 1-Click SLM Load Strip (shown once on the latest eligible reply) */}
                {msg.id === lastUpgradeEligibleId &&
                  webLLMStatus === 'unloaded' &&
                  onLoadWebLLM && (
                    <div
                      data-testid="ast-search-upgrade-bar"
                      className="px-3 py-2 rounded-xl bg-[#0c111d] border border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400"
                    >
                      <span>
                        {msg.synthesisMode === 'chat'
                          ? 'Local AI model not loaded — load one to use General Chat'
                          : msg.synthesisMode === 'no-match'
                          ? 'Local AI model not loaded — load one for AI explanations or General Chat'
                          : 'Local AI model not loaded — showing direct code search matches'}
                      </span>
                      <button
                        type="button"
                        data-testid="inline-load-slm-btn"
                        onClick={onLoadWebLLM}
                        className="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-lg bg-sky-950/70 hover:bg-sky-900/80 border border-sky-500/40 text-sky-300 hover:text-sky-200 font-mono text-[11px] cursor-pointer transition-colors emil-press"
                      >
                        <Cpu className="w-3 h-3 shrink-0" />
                        <span>Load {selectedModelLabel}</span>
                      </button>
                    </div>
                  )}

                {msg.synthesisMode === 'no-match' && webLLMStatus === 'ready' && (
                  <div
                    data-testid="no-match-slm-skipped-note"
                    className="px-3 py-2 rounded-xl bg-[#0c111d] border border-slate-800/80 text-xs text-slate-400"
                  >
                    0 matching code definitions found, so{' '}
                    <span className="font-mono text-sky-300">{selectedModelLabel}</span> was not called to avoid hallucinations. Try a symbol name,{' '}
                    <code className="font-mono text-sky-300">/overview</code>, or switch to{' '}
                    <strong className="text-emerald-300">General</strong> mode.
                  </div>
                )}

                {/* Quiet Execution Metadata Footer (Latency, Retrieved Count, Audit Trace Trigger) */}
                {msg.metrics && (msg.metrics.latencyMs > 0 || (msg.metrics.astNodesSearched ?? 0) > 0) && (
                  <div className="flex items-center flex-wrap gap-3 text-[11px] font-mono text-slate-400 pt-1">
                    <span className="inline-flex items-center space-x-1 tabular-nums">
                      <Clock className="w-3 h-3" />
                      <span>{(msg.metrics.latencyMs / 1000).toFixed(1)}s</span>
                    </span>
                    {(!msg.searchHits || msg.searchHits.length === 0) &&
                      (msg.metrics.astNodesSearched ?? 0) > 0 && (
                      <span className="inline-flex items-center space-x-1">
                        <Layers className="w-3 h-3" />
                        <span>{msg.metrics.astNodesSearched} matches</span>
                      </span>
                    )}
                    {traceAvailable && onOpenTraceAudit && msg.id !== 'welcome-msg' && (
                      <button
                        type="button"
                        data-testid="open-trace-audit-btn"
                        onClick={onOpenTraceAudit}
                        className="inline-flex items-center space-x-1 text-slate-400 hover:text-sky-300 transition-colors cursor-pointer focus:outline-none focus-visible:underline"
                      >
                        <Terminal className="w-3 h-3" />
                        <span>Audit Trace</span>
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}

          {/* Inline In-Flight Progress Indicator (replaces permanent AgenticLoopBanner) */}
          {isBusy && (
            <div
              data-testid="studio-progress-status"
              role="status"
              aria-live="polite"
              className="rounded-xl bg-[#0c111d] border border-sky-500/30 p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center space-x-2.5 min-w-0">
                  <div className="flex items-center space-x-1" aria-hidden="true">
                    <span className="w-1.5 h-1.5 rounded-full bg-sky-400 emil-dot" />
                    <span className="w-1.5 h-1.5 rounded-full bg-sky-400 emil-dot emil-dot-2" />
                    <span className="w-1.5 h-1.5 rounded-full bg-sky-400 emil-dot emil-dot-3" />
                  </div>
                  <span className="text-xs font-semibold text-sky-300">{status.state}</span>
                  <span className="text-xs text-slate-400 truncate">
                    {status.currentStepMessage}
                  </span>
                </div>
                {onCancel && (
                  <button
                    type="button"
                    onClick={onCancel}
                    className="px-2 py-1 rounded-md bg-rose-950/60 hover:bg-rose-900 border border-rose-700/60 text-rose-300 text-[11px] font-medium flex items-center space-x-1 cursor-pointer shrink-0"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    <span>Stop</span>
                  </button>
                )}
              </div>

              <div className="space-y-2" aria-hidden="true">
                <div className="h-2.5 w-3/4 rounded bg-slate-800/80 animate-pulse" />
                <div className="h-2.5 w-1/2 rounded bg-slate-800/60 animate-pulse" />
              </div>
            </div>
          )}
        </div>
      )}

      <div ref={bottomRef} />
    </div>
  );
});
