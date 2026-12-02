import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Send,
  Square,
  Terminal,
  HelpCircle,
  Activity,
  Search,
  Compass,
  MessageSquare,
  Database,
  Loader2,
  Layers,
} from 'lucide-react';
import {
  AgentStatus,
  InputQueryMode,
  RepoGroup,
  SearchMatcherMode,
  SearchScopeMode,
  WebLLMLoadingStatus,
} from '../../types';
import { formatCommandSubmission } from '../../utils/commandRouter';

export interface ResearchComposerSubmitOptions {
  searchMode?: SearchMatcherMode;
  scopeMode?: SearchScopeMode;
}

export interface ResearchComposerProps {
  status: AgentStatus;
  onSubmit: (query: string, options?: ResearchComposerSubmitOptions) => void;
  onCancel: () => void;
  activeRepoName?: string | null;
  activeGroup?: RepoGroup | null;
  onOpenRepoGroups?: () => void;
  hasActiveRepo?: boolean;
  webLLMStatus?: WebLLMLoadingStatus;
  selectedModelLabel?: string;
  webLLMProgress?: number;
  activeMode?: InputQueryMode;
  onModeChange?: (mode: InputQueryMode) => void;
  searchMode?: SearchMatcherMode;
  onSearchModeChange?: (mode: SearchMatcherMode) => void;
}

interface SlashCommandItem {
  cmd: string;
  label: string;
  desc: string;
  icon: React.ReactNode;
  directSubmit: boolean;
  switchMode?: InputQueryMode;
}

const SLASH_COMMANDS: SlashCommandItem[] = [
  {
    cmd: '/search ',
    label: '/search <query>',
    desc: 'Search your repository code and docs (Codebase mode)',
    icon: <Search className="w-3.5 h-3.5 text-sky-400" />,
    directSubmit: false,
    switchMode: 'search',
  },
  {
    cmd: '/chat ',
    label: '/chat <prompt>',
    desc: 'General chat with the local AI model (no repo search)',
    icon: <MessageSquare className="w-3.5 h-3.5 text-emerald-400" />,
    directSubmit: false,
    switchMode: 'chat',
  },
  {
    cmd: '/overview',
    label: '/overview',
    desc: 'Summarize repository architecture and core components',
    icon: <Compass className="w-3.5 h-3.5 text-sky-400" />,
    directSubmit: true,
  },
  {
    cmd: '/status',
    label: '/status',
    desc: 'Inspect active repository, indexed files, and local AI model state',
    icon: <Activity className="w-3.5 h-3.5 text-emerald-400" />,
    directSubmit: true,
  },
  {
    cmd: '/help',
    label: '/help',
    desc: 'Show deterministic command reference',
    icon: <HelpCircle className="w-3.5 h-3.5 text-sky-400" />,
    directSubmit: true,
  },
];

export const ResearchComposer: React.FC<ResearchComposerProps> = ({
  status,
  onSubmit,
  onCancel,
  activeRepoName,
  activeGroup,
  onOpenRepoGroups,
  hasActiveRepo = false,
  webLLMStatus = 'unloaded',
  selectedModelLabel = 'Qwen 1.5B',
  webLLMProgress = 0,
  activeMode: controlledMode,
  onModeChange,
  searchMode: controlledSearchMode,
  onSearchModeChange,
}) => {
  const [input, setInput] = useState('');
  const [internalMode, setInternalMode] = useState<InputQueryMode>('search');
  const [internalSearchMode, setInternalSearchMode] = useState<SearchMatcherMode>('hybrid');
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const effectiveMode = controlledMode ?? internalMode;
  const setMode = (next: InputQueryMode) => {
    if (controlledMode === undefined) {
      setInternalMode(next);
    }
    onModeChange?.(next);
  };

  const effectiveSearchMode = controlledSearchMode ?? internalSearchMode;
  const setSearchMode = (next: SearchMatcherMode) => {
    if (controlledSearchMode === undefined) {
      setInternalSearchMode(next);
    }
    onSearchModeChange?.(next);
  };

  const isBusy =
    status.state === 'Thinking' ||
    status.state === 'Searching AST' ||
    status.state === 'Synthesizing';

  const isSlmReady = webLLMStatus === 'ready';
  const isSlmLoading = webLLMStatus === 'loading';
  const clampedPct = Math.min(100, Math.max(0, Math.round(webLLMProgress)));

  const filteredCommands = useMemo(() => {
    if (!input.startsWith('/')) return [];
    const query = input.toLowerCase();
    return SLASH_COMMANDS.filter(
      (item) =>
        item.cmd.toLowerCase().startsWith(query) ||
        item.label.toLowerCase().startsWith(query) ||
        query === '/'
    );
  }, [input]);

  useEffect(() => {
    if (input.startsWith('/') && filteredCommands.length > 0) {
      setIsMenuOpen(true);
      setSelectedIndex(0);
    } else {
      setIsMenuOpen(false);
    }
  }, [input, filteredCommands.length]);

  const handleSubmit = (overrideQuery?: string) => {
    const rawTarget = (overrideQuery ?? input).trim();
    if (!rawTarget || isBusy) return;
    setIsMenuOpen(false);
    const formatted = overrideQuery
      ? rawTarget
      : formatCommandSubmission(rawTarget, effectiveMode);
    if (!formatted) return;
    if (effectiveMode === 'search' && effectiveSearchMode !== 'hybrid') {
      onSubmit(formatted, {
        searchMode: effectiveSearchMode,
      });
    } else {
      onSubmit(formatted);
    }
    setInput('');
  };

  const handleSelectCommand = (item: SlashCommandItem) => {
    if (item.directSubmit) {
      handleSubmit(item.cmd);
    } else {
      if (item.switchMode) {
        setMode(item.switchMode);
        setInput('');
      } else {
        setInput(item.cmd);
      }
      setIsMenuOpen(false);
      textareaRef.current?.focus();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (isMenuOpen && filteredCommands.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % filteredCommands.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev - 1 + filteredCommands.length) % filteredCommands.length);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setIsMenuOpen(false);
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const selected = filteredCommands[selectedIndex];
        if (selected) {
          handleSelectCommand(selected);
          return;
        }
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 132)}px`;
    }
  }, [input]);

  const placeholderText =
    effectiveMode === 'chat'
      ? 'Ask General Chat (local AI model, no repo lookup)...'
      : activeGroup
      ? `Search ${activeGroup.name} group (type / for commands)...`
      : hasActiveRepo || activeRepoName
      ? `Search ${activeRepoName || 'repository'} (type / for commands)...`
      : 'Connect a repository to search code, or switch to General mode...';

  return (
    <div className="w-full px-3 sm:px-6 pb-3 sm:pb-4 pt-2 shrink-0 bg-gradient-to-t from-[#070a12] via-[#070a12]/95 to-transparent">
      <form
        data-testid="chat-input-form"
        onSubmit={(e) => {
          e.preventDefault();
          handleSubmit();
        }}
        className="w-full max-w-[68ch] mx-auto relative"
      >
        {/* Interactive Slash Commands Popover Menu */}
        {isMenuOpen && filteredCommands.length > 0 && !isBusy && (
          <div
            data-testid="slash-commands-popover"
            className="absolute bottom-full left-0 right-0 mb-2 p-1.5 bg-[#0c111d] border border-slate-700/80 rounded-xl shadow-2xl z-30 overflow-hidden"
          >
            <div className="px-2.5 py-1 text-[11px] font-mono text-slate-400 font-semibold border-b border-slate-800/80 flex items-center justify-between">
              <span className="flex items-center space-x-1.5">
                <Terminal className="w-3.5 h-3.5 text-sky-400" />
                <span>Commands</span>
              </span>
              <span className="text-[10px] text-slate-400 hidden sm:inline">
                &uarr;&darr; navigate &bull; Enter select &bull; Esc close
              </span>
            </div>
            <div className="py-1 space-y-0.5">
              {filteredCommands.map((item, idx) => {
                const isSelected = idx === selectedIndex;
                const cleanCmdId = item.cmd.replace(/[^a-z]/g, '');
                return (
                  <button
                    key={item.cmd}
                    type="button"
                    data-testid={`slash-cmd-${cleanCmdId}`}
                    onClick={() => handleSelectCommand(item)}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    className={`w-full px-2.5 py-1.5 rounded-lg text-left flex items-center justify-between transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-sky-950/70 text-sky-200 border border-sky-700/50'
                        : 'text-slate-300 hover:bg-slate-800/60 border border-transparent'
                    }`}
                  >
                    <div className="flex items-center space-x-2 min-w-0">
                      <span className="shrink-0">{item.icon}</span>
                      <span className="font-mono text-xs font-semibold text-sky-300">
                        {item.label}
                      </span>
                    </div>
                    <span className="text-xs text-slate-400 truncate max-w-[280px] pl-3">
                      {item.desc}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Elevated Studio Composer Card */}
        <div className="rounded-2xl bg-[#0c111d] border border-slate-700/70 focus-within:border-sky-500/60 shadow-lg shadow-black/40 transition-colors p-2.5 sm:p-3 flex flex-col gap-2">
          <textarea
            ref={textareaRef}
            data-testid="chat-input-textarea"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholderText}
            rows={1}
            aria-label="Ask a research question about the codebase"
            className="block w-full bg-transparent px-1.5 py-1 text-sm leading-6 text-slate-100 placeholder-slate-400 focus:outline-none resize-none"
            disabled={isBusy}
          />

          {/* Bottom Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-800/70">
            {/* Left: Mode Switcher + Search Precision Controls + Optional Non-Blocking SLM Download Status */}
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <div
                data-testid="chat-mode-selector"
                role="group"
                aria-label="Chat mode"
                className="h-7 p-0.5 rounded-lg bg-[#070a12] border border-slate-800 flex items-center shrink-0 select-none"
              >
                <button
                  type="button"
                  data-testid="mode-pill-search"
                  aria-pressed={effectiveMode === 'search'}
                  onClick={() => setMode('search')}
                  disabled={isBusy}
                  className={`h-full px-2 rounded-md text-[11px] font-medium flex items-center space-x-1 transition-colors cursor-pointer disabled:opacity-50 focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-400 ${
                    effectiveMode === 'search'
                      ? 'bg-sky-950/90 text-sky-300 border border-sky-500/40'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                  title="Codebase Search (/search): Keyword, regex, and semantic code search"
                >
                  <Database className="w-3 h-3 shrink-0" />
                  <span>Codebase</span>
                </button>
                <button
                  type="button"
                  data-testid="mode-pill-chat"
                  aria-pressed={effectiveMode === 'chat'}
                  onClick={() => setMode('chat')}
                  disabled={isBusy}
                  className={`h-full px-2 rounded-md text-[11px] font-medium flex items-center space-x-1 transition-colors cursor-pointer disabled:opacity-50 focus:outline-none focus-visible:ring-1 focus-visible:ring-emerald-400 ${
                    effectiveMode === 'chat'
                      ? 'bg-emerald-950/90 text-emerald-300 border border-emerald-500/40'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                  title="General Chat (/chat): Multi-turn local WebGPU SLM chat"
                >
                  <MessageSquare className="w-3 h-3 shrink-0" />
                  <span>General</span>
                </button>
              </div>

              {effectiveMode === 'search' && (
                <>
                  {/* Matcher Mode Selector: Hybrid | Exact | Regex */}
                  <div
                    data-testid="search-matcher-selector"
                    role="group"
                    aria-label="Search matcher mode"
                    className="h-7 p-0.5 rounded-lg bg-[#070a12] border border-slate-800 flex items-center shrink-0 select-none"
                  >
                    {(['hybrid', 'exact', 'regex'] as const).map((matcher) => (
                      <button
                        key={matcher}
                        type="button"
                        data-testid={`matcher-pill-${matcher}`}
                        aria-pressed={effectiveSearchMode === matcher}
                        onClick={() => setSearchMode(matcher)}
                        disabled={isBusy}
                        className={`h-full px-2 rounded-md text-[10.5px] font-mono capitalize transition-colors cursor-pointer disabled:opacity-50 focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-400 ${
                          effectiveSearchMode === matcher
                            ? matcher === 'hybrid'
                              ? 'bg-sky-950/90 text-sky-300 border border-sky-500/40'
                              : 'bg-amber-950/80 text-amber-300 border border-amber-500/40'
                            : 'text-slate-400 hover:text-slate-200 border border-transparent'
                        }`}
                        title={
                          matcher === 'hybrid'
                            ? 'Hybrid search: combines exact keywords, code structure, and meaning'
                            : matcher === 'exact'
                            ? 'Exact literal text match across indexed files'
                            : 'Regular expression match (/pattern/)'
                        }
                      >
                        {matcher}
                      </button>
                    ))}
                  </div>

                  {/* Active Repo Group / Scope Pill */}
                  {(activeGroup || onOpenRepoGroups) && (
                    <button
                      type="button"
                      data-testid="composer-scope-chip"
                      onClick={() => onOpenRepoGroups?.()}
                      disabled={isBusy || !onOpenRepoGroups}
                      className={`h-7 px-2 rounded-lg border text-[10.5px] font-mono flex items-center space-x-1.5 transition-colors shrink-0 select-none ${
                        activeGroup
                          ? 'bg-sky-950/80 border-sky-500/40 text-sky-300 hover:bg-sky-900/70 cursor-pointer'
                          : 'bg-[#070a12] border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700 cursor-pointer'
                      } disabled:opacity-50`}
                      title={
                        activeGroup
                          ? `Searching group "${activeGroup.name}" (${activeGroup.repoIds.join(', ')}). Click to manage Repo Groups.`
                          : 'Group multiple related repositories for focused cross-repo search'
                      }
                    >
                      <Layers className="w-3 h-3 text-sky-400 shrink-0" />
                      <span className="max-w-[140px] truncate">
                        {activeGroup
                          ? `${activeGroup.name} (${activeGroup.repoIds.length})`
                          : 'Repo Groups'}
                      </span>
                    </button>
                  )}
                </>
              )}

              {isSlmLoading && (
                <div
                  data-testid="webllm-loading-banner"
                  role="status"
                  aria-live="polite"
                  className="hidden sm:flex items-center space-x-1.5 text-[11px] font-mono text-sky-300 truncate"
                >
                  <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                  <span className="truncate">
                    Loading {selectedModelLabel} ({clampedPct}%) &mdash; code search stays ready
                  </span>
                </div>
              )}
            </div>

            {/* Right: Shortcut Hint + Submit / Stop */}
            <div className="flex items-center space-x-2 shrink-0">
              {!input && !isBusy && (
                <kbd
                  data-testid="chat-focus-shortcut"
                  className="hidden sm:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono bg-[#070a12] text-slate-400 border border-slate-800 rounded select-none"
                  title="Focus input"
                >
                  {typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.userAgent)
                    ? '⌘K'
                    : 'Ctrl+K'}
                </kbd>
              )}

              {isBusy ? (
                <button
                  type="button"
                  data-testid="chat-stop-btn"
                  onClick={onCancel}
                  className="h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-500 focus-visible:ring-2 focus-visible:ring-rose-400 text-white font-medium text-xs flex items-center space-x-1.5 whitespace-nowrap transition-colors cursor-pointer emil-press focus:outline-none"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="chat-send-btn"
                  disabled={!input.trim()}
                  onClick={() => handleSubmit()}
                  className={`h-8 px-3 rounded-lg disabled:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium text-xs flex items-center space-x-1.5 whitespace-nowrap transition-colors cursor-pointer emil-press focus:outline-none ${
                    effectiveMode === 'chat'
                      ? 'bg-emerald-700 hover:bg-emerald-600 focus-visible:ring-2 focus-visible:ring-emerald-400'
                      : 'bg-sky-700 hover:bg-sky-600 focus-visible:ring-2 focus-visible:ring-sky-400'
                  }`}
                >
                  <Send className="w-3 h-3" />
                  <span>{effectiveMode === 'chat' ? 'Ask AI' : isSlmReady ? 'Ask Code' : 'Search'}</span>
                </button>
              )}
            </div>
          </div>

          {effectiveMode === 'search' && !isBusy && (
            <div
              data-testid="search-operator-hints"
              className="hidden sm:flex items-center px-1 text-[11px] text-slate-400 font-mono"
            >
              <span className="truncate">
                Filters: <span className="text-slate-300">repo:</span>{' '}
                <span className="text-slate-300">path:</span>{' '}
                <span className="text-slate-300">-path:</span>{' '}
                <span className="text-slate-300">lang:</span>{' '}
                <span className="text-slate-300">type:</span>{' '}
                <span className="text-slate-300">&quot;exact&quot;</span>{' '}
                <span className="text-slate-300">/regex/</span>
              </span>
            </div>
          )}
        </div>
      </form>
    </div>
  );
};
