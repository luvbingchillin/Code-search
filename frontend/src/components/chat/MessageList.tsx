import React, { useEffect, useRef, useState, useMemo } from 'react';
import { Bot, User, Code2, ChevronDown, Sparkles, Copy, Check, Search, Cpu } from 'lucide-react';
import Prism from 'prismjs';
import 'prismjs/components/prism-python';
import 'prismjs/components/prism-javascript';
import 'prismjs/components/prism-typescript';
import 'prismjs/components/prism-json';
import { AstCodeChunk, ChatMessage, ReActState, WebLLMLoadingStatus } from '../../types';

interface MessageListProps {
  messages: ChatMessage[];
  chunks: AstCodeChunk[];
  onSelectChunk: (chunkId: string) => void;
  streamingTokens?: string;
  isSynthesizing?: boolean;
  agentState?: ReActState;
  activeRepoName?: string | null;
  webLLMStatus?: WebLLMLoadingStatus;
  selectedModelLabel?: string;
  onLoadWebLLM?: () => void;
}

interface CodeBlockProps {
  code: string;
  language?: string;
}

const CodeBlock: React.FC<CodeBlockProps> = ({ code, language = 'python' }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(code);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }
    } catch (e) {
      console.warn('Clipboard write failed:', e);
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
      // Fallback to unhighlighted pre/code
    }
    return null;
  }, [code, language]);

  return (
    <div className="my-2 rounded-lg border border-slate-700 bg-slate-950 overflow-hidden text-xs shadow-inner">
      <div className="flex items-center justify-between px-3 py-1.5 bg-slate-900 border-b border-slate-800 text-[11px] font-mono text-slate-400">
        <span className="font-semibold text-slate-200 uppercase tracking-wider">{language || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className={`flex items-center space-x-1 transition-all px-2 py-0.5 rounded focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-400 cursor-pointer emil-press ${
            copied
              ? 'text-emerald-300 bg-emerald-950/80 border border-emerald-500/70 emil-spring-pop'
              : 'text-slate-300 hover:text-white hover:bg-slate-800'
          }`}
          title={copied ? 'Copied to clipboard' : 'Copy code snippet'}
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-400" />
              <span className="text-emerald-400 text-[11px] font-medium">Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              <span className="text-[11px]">Copy</span>
            </>
          )}
        </button>
      </div>
      <div className="p-3 overflow-x-auto font-mono leading-5">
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
};

function renderFormattedInlineText(
  text: string,
  isUser: boolean,
  symbolMap?: Map<string, string>,
  onSelectChunk?: (chunkId: string) => void
) {
  // Regex to match **bold**, *italic*, or `code`
  const regex = /(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`]+`)/g;
  const parts = text.split(regex);

  return parts.map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong
          key={index}
          className={isUser ? 'font-bold text-white' : 'font-semibold text-gray-100'}
        >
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
      const matchedChunkId = !isUser && symbolMap && onSelectChunk ? symbolMap.get(cleanSymbol) : undefined;
      if (matchedChunkId) {
        return (
          <button
            key={index}
            type="button"
            data-testid={`inline-symbol-${matchedChunkId}`}
            onClick={() => onSelectChunk?.(matchedChunkId)}
            className="bg-sky-950/70 hover:bg-sky-900/80 text-sky-300 hover:text-sky-100 border border-sky-500/40 hover:border-sky-400 px-1 py-0.5 rounded font-mono text-[11px] cursor-pointer transition-colors underline decoration-sky-400/50 underline-offset-2"
            title={`View ${cleanSymbol} in code viewer & 3D map`}
          >
            {codeText}
          </button>
        );
      }
      return (
        <code
          key={index}
          className={
            isUser
              ? 'bg-slate-800 text-sky-200 border border-slate-700/80 px-1 py-0.5 rounded font-mono text-[11px]'
              : 'bg-slate-800 text-sky-300 border border-slate-700/60 px-1 py-0.5 rounded font-mono text-[11px]'
          }
        >
          {codeText}
        </code>
      );
    }
    return <React.Fragment key={index}>{part}</React.Fragment>;
  });
}

const MarkdownMessageContent: React.FC<{
  content: string;
  isUser: boolean;
  symbolMap?: Map<string, string>;
  onSelectChunk?: (chunkId: string) => void;
}> = ({ content, isUser, symbolMap, onSelectChunk }) => {
  // Split by fenced code blocks
  const parts = content.split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-2 leading-relaxed font-sans text-sm">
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
              if (!trimmed) {
                return <div key={lineIdx} className="h-1" />;
              }
              if (/^---+$/.test(trimmed)) {
                return <hr key={lineIdx} className="border-t border-slate-800/90 my-2" />;
              }
              if (trimmed.startsWith('#### ')) {
                return (
                  <h5 key={lineIdx} className="font-semibold text-sky-300 text-xs uppercase tracking-wider mt-2.5 mb-0.5">
                    {renderFormattedInlineText(trimmed.slice(5), isUser, symbolMap, onSelectChunk)}
                  </h5>
                );
              }
              if (trimmed.startsWith('### ')) {
                return (
                  <h4 key={lineIdx} className="font-semibold text-gray-100 text-sm mt-2 mb-0.5">
                    {renderFormattedInlineText(trimmed.slice(4), isUser, symbolMap, onSelectChunk)}
                  </h4>
                );
              }
              if (trimmed.startsWith('## ')) {
                return (
                  <h3 key={lineIdx} className="font-bold text-gray-100 text-base mt-2.5 mb-1">
                    {renderFormattedInlineText(trimmed.slice(3), isUser, symbolMap, onSelectChunk)}
                  </h3>
                );
              }
              if (trimmed.startsWith('> ')) {
                return (
                  <div
                    key={lineIdx}
                    className="pl-2.5 py-1 my-1 border-l border-sky-500/60 bg-slate-950/50 rounded-r text-xs text-slate-300"
                  >
                    {renderFormattedInlineText(trimmed.slice(2), isUser, symbolMap, onSelectChunk)}
                  </div>
                );
              }
              const orderedMatch = trimmed.match(/^(\d+)\.\s+(.*)$/);
              if (orderedMatch) {
                return (
                  <div key={lineIdx} className="flex items-start space-x-2 pl-1 my-0.5">
                    <span className="text-sky-400 font-mono text-xs mt-0.5 select-none shrink-0">
                      {orderedMatch[1]}.
                    </span>
                    <span className="flex-1">{renderFormattedInlineText(orderedMatch[2], isUser, symbolMap, onSelectChunk)}</span>
                  </div>
                );
              }
              if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
                return (
                  <div key={lineIdx} className="flex items-start space-x-2 pl-1 my-0.5">
                    <span className={isUser ? 'text-sky-300 mt-1 select-none' : 'text-sky-400 mt-1 select-none'}>
                      •
                    </span>
                    <span className="flex-1">{renderFormattedInlineText(trimmed.slice(2), isUser, symbolMap, onSelectChunk)}</span>
                  </div>
                );
              }
              return (
                <p key={lineIdx} className="leading-relaxed">
                  {renderFormattedInlineText(line, isUser, symbolMap, onSelectChunk)}
                </p>
              );
            })}
          </React.Fragment>
        );
      })}
    </div>
  );
};

export const MessageList: React.FC<MessageListProps> = ({
  messages,
  chunks,
  onSelectChunk,
  streamingTokens,
  isSynthesizing = false,
  agentState,
  activeRepoName,
  webLLMStatus,
  selectedModelLabel,
  onLoadWebLLM,
}) => {
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const isAgentWorking =
    isSynthesizing ||
    agentState === 'Thinking' ||
    agentState === 'Searching AST' ||
    agentState === 'Synthesizing';

  const symbolMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of chunks) {
      map.set(c.identifier, c.id);
    }
    return map;
  }, [chunks]);

  const loadingStageLabel =
    agentState === 'Thinking'
      ? 'Thinking...'
      : agentState === 'Searching AST'
      ? 'Searching definitions...'
      : 'Synthesizing response...';

  useEffect(() => {
    if (typeof bottomRef.current?.scrollIntoView === 'function') {
      bottomRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isAgentWorking, agentState]);

  const getChunkById = (id: string): AstCodeChunk | undefined => {
    return chunks.find((c) => c.id === id);
  };

  const showEmptyWelcome =
    messages.length === 0 ||
    (messages.length === 1 &&
      messages[0].id === 'welcome-msg' &&
      (!messages[0].citedChunks || messages[0].citedChunks.length === 0));
  const visibleMessages = showEmptyWelcome ? [] : messages;

  return (
    <div
      data-testid="message-list"
      role="log"
      aria-live="polite"
      aria-label="Conversation messages"
      className="flex-1 overflow-y-auto p-4 space-y-4 text-sm"
    >
      {showEmptyWelcome && (
        <div data-testid="chat-empty-welcome" className="h-full flex flex-col items-center justify-center p-6 text-center select-none">
          <div className="w-12 h-12 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-center mb-3 text-sky-400 shadow-xs">
            <Bot className="w-6 h-6" />
          </div>
          <h3 className="text-sm font-semibold text-slate-200 mb-1 font-sans">
            Welcome to CodeSeek AI Developer Assistant
          </h3>
          {activeRepoName && (
            <span
              data-testid="welcome-active-repo-badge"
              className="mb-2 inline-flex items-center space-x-1.5 px-2.5 py-0.5 rounded-full bg-slate-900 border border-slate-700/80 text-[11px] font-mono text-sky-300"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              <span>Connected: {activeRepoName}</span>
            </span>
          )}
          <p className="text-xs text-slate-400 max-w-sm mb-4 leading-relaxed font-sans">
            Search Python codebases, explore function hierarchies, and inspect call graphs across local repositories.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 max-w-md w-full text-left text-xs font-mono">
            <div className="p-2.5 rounded-lg bg-slate-900/60 border border-slate-800 text-slate-300">
              <span className="text-sky-400 font-semibold block mb-0.5">1. Connect</span>
              <span className="text-[11px] text-slate-400 font-sans">Select psf/requests or index a local codebase</span>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-900/60 border border-slate-800 text-slate-300">
              <span className="text-emerald-400 font-semibold block mb-0.5">2. Query</span>
              <span className="text-[11px] text-slate-400 font-sans">Ask for functions, classes, or architecture</span>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-900/60 border border-slate-800 text-slate-300">
              <span className="text-amber-400 font-semibold block mb-0.5">3. Inspect</span>
              <span className="text-[11px] text-slate-400 font-sans">Traverse multi-hop calls in split viewer</span>
            </div>
          </div>
        </div>
      )}

      {visibleMessages.map((msg) => {
        const isUser = msg.role === 'user';

        return (
          <div
            key={msg.id}
            data-testid={`chat-message-${msg.id}`}
            className={`flex items-start space-x-3 ${isUser ? 'flex-row-reverse space-x-reverse' : ''}`}
          >
            {/* Avatar */}
            <div
              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 text-xs shadow-xs ${
                isUser
                  ? 'bg-slate-800 border border-slate-700 text-slate-200'
                  : 'bg-slate-900 border border-slate-700 text-sky-400'
              }`}
            >
              {isUser ? <User className="w-4 h-4" /> : <Bot className="w-4 h-4" />}
            </div>

            {/* Bubble */}
            <div
              className={`max-w-[85%] rounded-xl px-3.5 py-2.5 ${
                isUser
                  ? 'bg-[#121724] border border-slate-700/80 text-slate-100 rounded-tr-none shadow-sm'
                  : 'bg-slate-900/90 border border-slate-700/80 text-slate-100 rounded-tl-none shadow-sm'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1.5 text-[11px] text-slate-400">
                <div className="flex items-center flex-wrap gap-1.5 min-w-0">
                  <span className={`font-semibold ${isUser ? 'text-slate-200' : 'text-sky-300'}`}>
                    {isUser ? 'You' : 'CodeSeek Agent'}
                  </span>
                  {!isUser && msg.synthesisMode === 'slm' && (
                    <span
                      data-testid="message-mode-badge"
                      className="inline-flex items-center space-x-1 px-1.5 py-0.5 rounded bg-sky-950/70 border border-sky-500/50 text-sky-300 font-mono text-[10px]"
                    >
                      <Cpu className="w-2.5 h-2.5 shrink-0" />
                      <span>{msg.modelLabel ? `${msg.modelLabel} • Codebase RAG` : 'Codebase RAG'}</span>
                    </span>
                  )}
                  {!isUser && msg.synthesisMode === 'ast-search' && (
                    <span
                      data-testid="message-mode-badge"
                      className="inline-flex items-center space-x-1 px-1.5 py-0.5 rounded bg-slate-800/90 border border-slate-700 text-slate-300 font-mono text-[10px]"
                    >
                      <Search className="w-2.5 h-2.5 text-sky-400 shrink-0" />
                      <span>Codebase AST • No SLM</span>
                    </span>
                  )}
                  {!isUser && msg.synthesisMode === 'chat' && (
                    <span
                      data-testid="message-mode-badge"
                      className={`inline-flex items-center space-x-1 px-1.5 py-0.5 rounded border font-mono text-[10px] ${
                        msg.modelLabel
                          ? 'bg-emerald-950/60 border-emerald-600/50 text-emerald-300'
                          : 'bg-amber-950/60 border-amber-600/50 text-amber-300'
                      }`}
                    >
                      <Cpu className="w-2.5 h-2.5 shrink-0" />
                      <span>{msg.modelLabel ? `${msg.modelLabel} • General Chat` : 'General Chat • SLM Required'}</span>
                    </span>
                  )}
                  {!isUser && msg.synthesisMode === 'no-match' && (
                    <span
                      data-testid="message-mode-badge"
                      className="inline-flex items-center space-x-1 px-1.5 py-0.5 rounded bg-slate-800/90 border border-slate-700 text-slate-300 font-mono text-[10px]"
                    >
                      <Search className="w-2.5 h-2.5 text-slate-400 shrink-0" />
                      <span>Codebase AST • No Match</span>
                    </span>
                  )}
                </div>
                <span className="text-slate-400 text-[11px] shrink-0">
                  {msg.timestamp}
                </span>
              </div>

              {/* Collapsible Thoughts Accordion if available */}
              {msg.thoughts && msg.thoughts.length > 0 && (
                <details
                  data-testid="thought-accordion"
                  className="mb-2 bg-slate-950/90 rounded-md border border-slate-700/80 text-xs p-2"
                >
                  <summary className="cursor-pointer text-slate-300 hover:text-white font-mono text-[11px] flex items-center justify-between select-none focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-400 rounded">
                    <span className="flex items-center space-x-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                      <span>Reasoning Process ({msg.thoughts.length} steps)</span>
                    </span>
                    <ChevronDown className="w-3 h-3 text-slate-400 transition-transform duration-200" />
                  </summary>
                  <ul className="mt-2 space-y-1 list-disc list-inside text-slate-300 pl-1 text-[11px]">
                    {msg.thoughts.map((th, i) => (
                      <li key={i}>{th}</li>
                    ))}
                  </ul>
                </details>
              )}

              {/* Formatted Markdown Content */}
              <MarkdownMessageContent
                content={msg.content}
                isUser={isUser}
                symbolMap={symbolMap}
                onSelectChunk={onSelectChunk}
              />

              {/* Clickable AST Citations Badges */}
              {msg.citedChunks && msg.citedChunks.length > 0 && (
                <div className="mt-3 pt-2 border-t border-slate-800">
                  <div className="text-[11px] font-medium text-slate-400 mb-1.5 flex items-center space-x-1">
                    <Code2 className="w-3.5 h-3.5 text-sky-400" />
                    <span>Referenced Code:</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {msg.citedChunks.map((chunkId) => {
                      const chunk = getChunkById(chunkId);
                      const label = chunk
                        ? `${chunk.fileName}:${chunk.identifier}`
                        : chunkId.includes(':')
                        ? chunkId.split(':').slice(0, 2).join(':')
                        : chunkId;

                      return (
                        <button
                          key={chunkId}
                          type="button"
                          data-testid={`chunk-citation-${chunkId}`}
                          onClick={() => onSelectChunk(chunkId)}
                          className="group flex items-center space-x-1.5 text-xs px-2.5 py-1 rounded bg-sky-950/70 hover:bg-sky-900/80 border border-sky-500/40 hover:border-sky-400/80 text-sky-300 font-mono transition-all duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] shadow-xs cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 emil-press hover:-translate-y-0.5 hover:shadow-sky-500/10 active:scale-95"
                          title="Click to view definition in code viewer"
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-sky-400 transition-transform duration-150 group-hover:scale-125" />
                          <span>{label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Explicit Mode Reminder & 1-Click SLM Load Strip when no SLM is active */}
              {!isUser &&
                (msg.synthesisMode === 'ast-search' ||
                  msg.synthesisMode === 'no-match' ||
                  (msg.synthesisMode === 'chat' && !msg.modelLabel)) &&
                webLLMStatus === 'unloaded' &&
                onLoadWebLLM && (
                <div
                  data-testid="ast-search-upgrade-bar"
                  className="mt-2.5 pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400"
                >
                  <span>
                    {msg.synthesisMode === 'chat'
                      ? 'No local SLM loaded — load one to use General Chat'
                      : msg.synthesisMode === 'no-match'
                      ? 'No local SLM loaded (AST lookup only) — load one for AI synthesis or General Chat'
                      : 'No local SLM loaded — showing deterministic AST results'}
                  </span>
                  <button
                    type="button"
                    data-testid="inline-load-slm-btn"
                    onClick={onLoadWebLLM}
                    className="inline-flex items-center space-x-1 px-2 py-0.5 rounded bg-sky-950/70 hover:bg-sky-900/80 border border-sky-600/50 text-sky-300 hover:text-sky-200 font-mono text-[11px] cursor-pointer transition-colors"
                  >
                    <Cpu className="w-3 h-3 shrink-0" />
                    <span>Load {selectedModelLabel || 'SLM'}</span>
                  </button>
                </div>
              )}

              {/* Clarify why a loaded SLM was intentionally skipped on 0-match Codebase searches */}
              {!isUser && msg.synthesisMode === 'no-match' && webLLMStatus === 'ready' && (
                <div
                  data-testid="no-match-slm-skipped-note"
                  className="mt-2.5 pt-2 border-t border-slate-800/80 text-[11px] text-slate-400"
                >
                  0 matching code definitions found, so <span className="font-mono text-sky-300">{selectedModelLabel || 'local SLM'}</span> was not called to avoid hallucinations. Try a symbol name, <code className="font-mono text-sky-300">/overview</code>, or switch to <strong className="text-emerald-300">General</strong> mode.
                </div>
              )}
            </div>
          </div>
        );
      })}
      {/* Animated Loading / Thinking Indicator Bubble (word-by-word tokens stay in Traces stream) */}
      {isAgentWorking && (
        <div
          data-testid="agent-loading-bubble"
          aria-live="off"
          className="flex items-start space-x-3"
        >
          <div className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 text-xs shadow-xs bg-slate-900 border border-sky-500/50 text-sky-400">
            <Bot className="w-4 h-4 animate-pulse" />
          </div>
          <div className="max-w-[85%] min-w-[210px] rounded-xl px-3.5 py-2.5 bg-slate-900/90 border border-sky-500/40 text-slate-100 rounded-tl-none shadow-sm">
            <div className="flex items-center justify-between gap-3 mb-2 text-[11px] text-slate-400">
              <span className="font-semibold text-sky-400">CodeSeek Agent</span>
              <span className="text-sky-300/90 font-mono text-[11px]">{loadingStageLabel}</span>
            </div>
            <div className="flex items-center space-x-2 py-0.5">
              <div className="flex items-center space-x-1.5" aria-hidden="true">
                <span className="w-1.5 h-1.5 rounded-full bg-sky-400 emil-dot" />
                <span className="w-1.5 h-1.5 rounded-full bg-sky-400 emil-dot emil-dot-2" />
                <span className="w-1.5 h-1.5 rounded-full bg-sky-400 emil-dot emil-dot-3" />
              </div>
              <div className="flex-1 space-y-1.5 pl-1" aria-hidden="true">
                <div className="h-2 w-3/4 rounded bg-slate-800 animate-pulse" />
                <div className="h-2 w-1/2 rounded bg-slate-800/70 animate-pulse" />
              </div>
            </div>
          </div>
        </div>
      )}
      <div ref={bottomRef} />
    </div>
  );
};
