import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  ChatCircleText,
  CircleNotch,
  Code,
  Compass,
  MagnifyingGlass,
  PaperPlaneRight,
  Pulse,
  Question,
  SlidersHorizontal,
  Stack,
  Stop,
  TerminalWindow,
  X,
} from '@phosphor-icons/react';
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
  onLoadWebLLM?: () => void;
  activeMode?: InputQueryMode;
  onModeChange?: (mode: InputQueryMode) => void;
  searchMode?: SearchMatcherMode;
  onSearchModeChange?: (mode: SearchMatcherMode) => void;
  scopeMode?: SearchScopeMode;
  onScopeModeChange?: (scope: SearchScopeMode) => void;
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
    desc: 'Search repository code and docs (Codebase mode)',
    icon: <MagnifyingGlass size={14} weight="regular" className="text-accent" />,
    directSubmit: false,
    switchMode: 'search',
  },
  {
    cmd: '/chat ',
    label: '/chat <prompt>',
    desc: 'General chat with the local AI model (no repo search)',
    icon: <ChatCircleText size={14} weight="regular" className="text-ok" />,
    directSubmit: false,
    switchMode: 'chat',
  },
  {
    cmd: '/overview',
    label: '/overview',
    desc: 'Summarize repository architecture and core components',
    icon: <Compass size={14} weight="regular" className="text-accent" />,
    directSubmit: true,
  },
  {
    cmd: '/status',
    label: '/status',
    desc: 'Inspect active repository, indexed files, and local AI model state',
    icon: <Pulse size={14} weight="regular" className="text-ok" />,
    directSubmit: true,
  },
  {
    cmd: '/help',
    label: '/help',
    desc: 'Show deterministic command reference',
    icon: <Question size={14} weight="regular" className="text-accent" />,
    directSubmit: true,
  },
];

const SEARCH_FILTER_CHIPS = [
  { label: 'repo:', snippet: 'repo:', desc: 'Filter to a specific repository' },
  { label: 'repo:*', snippet: 'repo:* ', desc: 'Search across all indexed repositories' },
  { label: 'path:', snippet: 'path:', desc: 'Include matching file path' },
  { label: '-path:', snippet: '-path:', desc: 'Exclude matching file path' },
  { label: 'lang:', snippet: 'lang:', desc: 'Filter by language (py, ts, go)' },
  { label: 'type:', snippet: 'type:', desc: 'Filter by AST kind (class, fn)' },
  { label: '"exact"', snippet: '""', desc: 'Exact phrase match' },
  { label: '/regex/', snippet: '//', desc: 'Regex match (combines with lang:/path:)' },
] as const;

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
  onLoadWebLLM,
  activeMode: controlledMode,
  onModeChange,
  searchMode: controlledSearchMode,
  onSearchModeChange,
  scopeMode: controlledScopeMode,
  onScopeModeChange,
}) => {
  const [input, setInput] = useState('');
  const [internalMode, setInternalMode] = useState<InputQueryMode>('search');
  const [internalSearchMode, setInternalSearchMode] = useState<SearchMatcherMode>('hybrid');
  const [internalScopeMode, setInternalScopeMode] = useState<SearchScopeMode>('active');
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isSearchOptionsOpen, setIsSearchOptionsOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);

  const effectiveMode = controlledMode ?? internalMode;
  const setMode = (next: InputQueryMode) => {
    if (controlledMode === undefined) {
      setInternalMode(next);
    }
    onModeChange?.(next);
    if (next === 'chat') {
      setIsSearchOptionsOpen(false);
    }
  };

  const effectiveSearchMode = controlledSearchMode ?? internalSearchMode;
  const setSearchMode = (next: SearchMatcherMode) => {
    if (controlledSearchMode === undefined) {
      setInternalSearchMode(next);
    }
    onSearchModeChange?.(next);
  };

  const effectiveScopeMode = controlledScopeMode ?? internalScopeMode;
  const setScopeMode = (next: SearchScopeMode) => {
    if (controlledScopeMode === undefined) {
      setInternalScopeMode(next);
    }
    onScopeModeChange?.(next);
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
      setIsSearchOptionsOpen(false);
      setSelectedIndex(0);
    } else {
      setIsMenuOpen(false);
    }
  }, [input, filteredCommands.length]);

  useEffect(() => {
    if (!isSearchOptionsOpen) return;
    const handlePointerDownOutside = (e: MouseEvent) => {
      if (formRef.current && !formRef.current.contains(e.target as Node)) {
        setIsSearchOptionsOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsSearchOptionsOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDownOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handlePointerDownOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [isSearchOptionsOpen]);

  const handleInsertFilterSnippet = (snippet: string) => {
    const trimmedRight = input.trimEnd();
    const prefix = trimmedRight.length > 0 ? `${trimmedRight} ` : '';
    const nextValue = `${prefix}${snippet}`;
    setInput(nextValue);
    setTimeout(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      const caretPos =
        snippet === '""' || snippet === '//' ? nextValue.length - 1 : nextValue.length;
      el.setSelectionRange?.(caretPos, caretPos);
    }, 0);
  };

  const handleSubmit = (overrideQuery?: string) => {
    const rawTarget = (overrideQuery ?? input).trim();
    if (!rawTarget || isBusy) return;
    setIsMenuOpen(false);
    setIsSearchOptionsOpen(false);
    const formatted = overrideQuery
      ? rawTarget
      : formatCommandSubmission(rawTarget, effectiveMode);
    if (!formatted) return;
    const isOverviewCmd = /^\/overview\b/i.test(formatted);
    if (effectiveMode === 'search' && !isOverviewCmd && (effectiveSearchMode !== 'hybrid' || effectiveScopeMode === 'all')) {
      onSubmit(formatted, {
        ...(effectiveSearchMode !== 'hybrid' ? { searchMode: effectiveSearchMode } : {}),
        ...(effectiveScopeMode === 'all' ? { scopeMode: 'all' } : {}),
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

  const scopeTargetLabel =
    effectiveScopeMode === 'all'
      ? 'all indexed repositories'
      : activeGroup
      ? `${activeGroup.name} group`
      : activeRepoName || 'repository';

  const placeholderText =
    effectiveMode === 'chat'
      ? 'Ask General Chat (local AI model, no repo lookup)...'
      : !(effectiveScopeMode === 'all' || activeGroup || hasActiveRepo || activeRepoName)
      ? 'Connect a repository to search code, or switch to General mode...'
      : effectiveSearchMode === 'exact'
      ? `Exact text match in ${scopeTargetLabel} (direct search, no AI)...`
      : effectiveSearchMode === 'regex'
      ? `Regex pattern in ${scopeTargetLabel} (direct search, no AI)...`
      : effectiveScopeMode === 'all'
      ? 'Search across all indexed repositories (type / for commands)...'
      : activeGroup
      ? `Search ${activeGroup.name} group (type / for commands)...`
      : `Search ${activeRepoName || 'repository'} (type / for commands)...`;

  const hasNonDefaultSearchOptions =
    effectiveSearchMode !== 'hybrid' || effectiveScopeMode === 'all' || Boolean(activeGroup);

  return (
    <div className="w-full px-3 sm:px-6 pb-3 sm:pb-4 pt-2 shrink-0 bg-canvas border-t border-subtle/60">
      <form
        ref={formRef}
        data-testid="chat-input-form"
        onSubmit={(e) => {
          e.preventDefault();
          handleSubmit();
        }}
        className="w-full max-w-3xl mx-auto relative"
      >
        {/* Interactive Slash Commands Popover Menu */}
        {isMenuOpen && filteredCommands.length > 0 && !isBusy && (
          <div
            data-testid="slash-commands-popover"
            className="absolute bottom-full left-0 right-0 mb-2 p-1.5 bg-panel border border-strong rounded-xl studio-shadow-popover z-30 overflow-hidden"
          >
            <div className="px-2.5 py-1 text-[11px] font-mono text-ink-muted font-semibold border-b border-subtle flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <TerminalWindow size={14} weight="duotone" className="text-accent" />
                <span>Commands</span>
              </span>
              <span className="text-[10px] text-ink-muted hidden sm:inline">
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
                        ? 'bg-accent-tint text-accent border border-accent-border'
                        : 'text-ink-secondary hover:bg-elevated border border-transparent'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="shrink-0">{item.icon}</span>
                      <span className="font-mono text-xs font-semibold text-accent">
                        {item.label}
                      </span>
                    </div>
                    <span className="text-xs text-ink-muted truncate max-w-[280px] pl-3">
                      {item.desc}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Progressive-Disclosure Search Options Popover */}
        {isSearchOptionsOpen && effectiveMode === 'search' && !isBusy && (
          <div
            data-testid="search-options-popover"
            role="region"
            aria-label="Search precision and filter options"
            className="absolute bottom-full left-0 mb-2 w-full sm:w-[440px] max-w-full p-3 bg-panel border border-strong rounded-xl studio-shadow-popover z-30 space-y-3 emil-popover"
          >
            <div className="flex items-center justify-between pb-2 border-b border-subtle">
              <span className="text-xs font-semibold text-ink flex items-center gap-1.5">
                <SlidersHorizontal size={14} weight="duotone" className="text-accent" />
                <span>Search Options</span>
              </span>
              <button
                type="button"
                onClick={() => setIsSearchOptionsOpen(false)}
                aria-label="Close search options"
                className="w-6 h-6 rounded-md text-ink-muted hover:text-ink hover:bg-elevated flex items-center justify-center cursor-pointer transition-colors"
              >
                <X size={13} weight="bold" />
              </button>
            </div>

            {/* Matcher Precision Row */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-ink-secondary">Match Mode</span>
                <span className="text-[10.5px] font-mono text-ink-muted">
                  {effectiveSearchMode === 'hybrid'
                    ? 'Keyword + AST + Semantic'
                    : effectiveSearchMode === 'exact'
                    ? 'Literal text · Direct (No AI)'
                    : 'Regex pattern · Direct (No AI)'}
                </span>
              </div>
              <div
                data-testid="search-matcher-selector"
                role="group"
                aria-label="Search matcher mode"
                className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-canvas border border-subtle select-none"
              >
                {(['hybrid', 'exact', 'regex'] as const).map((matcher) => (
                  <button
                    key={matcher}
                    type="button"
                    data-testid={`matcher-pill-${matcher}`}
                    aria-pressed={effectiveSearchMode === matcher}
                    onClick={() => setSearchMode(matcher)}
                    className={`h-7 px-2 rounded-md text-[11px] font-mono capitalize transition-colors cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-accent ${
                      effectiveSearchMode === matcher
                        ? matcher === 'hybrid'
                          ? 'bg-accent-tint text-accent border border-accent-border font-semibold'
                          : 'bg-warn-tint text-warn border border-warn-border font-semibold'
                        : 'text-ink-muted hover:text-ink border border-transparent'
                    }`}
                  >
                    {matcher}
                  </button>
                ))}
              </div>
            </div>

            {/* Scope Row: Active Repo / Group vs All Repos */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-ink-secondary">Search Scope</span>
                <span className="text-[10.5px] font-mono text-ink-muted">
                  {effectiveScopeMode === 'all'
                    ? 'Every indexed repository'
                    : activeGroup
                    ? `Group: ${activeGroup.name}`
                    : activeRepoName || 'Active repository'}
                </span>
              </div>
              <div
                data-testid="search-scope-selector"
                role="group"
                aria-label="Search repository scope"
                className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-canvas border border-subtle select-none"
              >
                <button
                  type="button"
                  data-testid="scope-pill-active"
                  aria-pressed={effectiveScopeMode !== 'all'}
                  onClick={() => setScopeMode('active')}
                  className={`h-7 px-2 rounded-md text-[11px] font-mono transition-colors cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-accent ${
                    effectiveScopeMode !== 'all'
                      ? 'bg-accent-tint text-accent border border-accent-border font-semibold'
                      : 'text-ink-muted hover:text-ink border border-transparent'
                  }`}
                >
                  {activeGroup ? 'Active Group' : 'Active Repo'}
                </button>
                <button
                  type="button"
                  data-testid="scope-pill-all"
                  aria-pressed={effectiveScopeMode === 'all'}
                  onClick={() => setScopeMode('all')}
                  className={`h-7 px-2 rounded-md text-[11px] font-mono transition-colors cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-accent ${
                    effectiveScopeMode === 'all'
                      ? 'bg-accent-tint text-accent border border-accent-border font-semibold'
                      : 'text-ink-muted hover:text-ink border border-transparent'
                  }`}
                >
                  All Repos
                </button>
              </div>
            </div>

            {/* Clickable Filter Operators */}
            <div data-testid="search-operator-hints" className="space-y-1.5">
              <span className="text-[11px] font-medium text-ink-secondary block">
                Insert Filter Operator
              </span>
              <div className="flex flex-wrap gap-1.5">
                {SEARCH_FILTER_CHIPS.map((chip) => (
                  <button
                    key={chip.label}
                    type="button"
                    data-testid={`filter-chip-${chip.label.replace(/[^a-z-]/g, '')}`}
                    onClick={() => handleInsertFilterSnippet(chip.snippet)}
                    title={chip.desc}
                    className="px-2 py-1 rounded-md bg-canvas hover:bg-accent-tint border border-subtle hover:border-accent-border text-[11px] font-mono text-ink-secondary hover:text-accent transition-colors cursor-pointer"
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Repo Groups Scope Action */}
            {onOpenRepoGroups && (
              <div className="pt-2 border-t border-subtle flex items-center justify-between gap-2">
                <span className="text-[11px] text-ink-muted truncate">
                  {activeGroup
                    ? `Active group: ${activeGroup.name} (${activeGroup.repoIds.length} repos)`
                    : 'Search across multiple repositories at once'}
                </span>
                <button
                  type="button"
                  data-testid="composer-scope-chip"
                  onClick={() => {
                    setIsSearchOptionsOpen(false);
                    onOpenRepoGroups();
                  }}
                  className="h-7 px-2.5 rounded-md bg-canvas hover:bg-elevated border border-subtle hover:border-strong text-[11px] font-mono text-accent flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
                >
                  <Stack size={13} weight="duotone" />
                  <span>{activeGroup ? 'Manage Groups' : 'Repo Groups'}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Elevated Studio Composer Card */}
        <div className="rounded-2xl bg-panel border border-strong/80 focus-within:border-accent studio-shadow-elevated transition-colors p-2.5 sm:p-3 flex flex-col gap-2">
          <textarea
            ref={textareaRef}
            data-testid="chat-input-textarea"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholderText}
            rows={1}
            aria-label="Ask a research question about the codebase"
            className="block w-full bg-transparent px-1.5 py-1 text-sm leading-6 text-ink placeholder:text-ink-muted focus:outline-none resize-none"
            disabled={isBusy}
          />

          {/* Clean Bottom Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-subtle">
            {/* Left: Mode Switcher + Compact Search Options Popover Trigger */}
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <div
                data-testid="chat-mode-selector"
                role="group"
                aria-label="Chat mode"
                className="h-7 p-0.5 rounded-lg bg-canvas border border-subtle flex items-center shrink-0 select-none"
              >
                <button
                  type="button"
                  data-testid="mode-pill-search"
                  aria-pressed={effectiveMode === 'search'}
                  onClick={() => setMode('search')}
                  disabled={isBusy}
                  className={`h-full px-2 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 focus:outline-none focus-visible:ring-1 focus-visible:ring-accent ${
                    effectiveMode === 'search'
                      ? 'bg-accent-tint text-accent border border-accent-border'
                      : 'text-ink-muted hover:text-ink border border-transparent'
                  }`}
                  title="Codebase Search (/search): Keyword, regex, and semantic code search"
                >
                  <Code size={13} weight={effectiveMode === 'search' ? 'duotone' : 'regular'} className="shrink-0" />
                  <span>Codebase</span>
                </button>
                <button
                  type="button"
                  data-testid="mode-pill-chat"
                  aria-pressed={effectiveMode === 'chat'}
                  onClick={() => setMode('chat')}
                  disabled={isBusy}
                  className={`h-full px-2 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 focus:outline-none focus-visible:ring-1 focus-visible:ring-ok ${
                    effectiveMode === 'chat'
                      ? 'bg-ok-tint text-ok border border-ok-border'
                      : 'text-ink-muted hover:text-ink border border-transparent'
                  }`}
                  title="General Chat (/chat): Multi-turn local WebGPU SLM chat"
                >
                  <ChatCircleText size={13} weight={effectiveMode === 'chat' ? 'duotone' : 'regular'} className="shrink-0" />
                  <span>General</span>
                </button>
              </div>

              {effectiveMode === 'search' && (
                <>
                  <button
                    type="button"
                    data-testid="search-options-toggle-btn"
                    aria-expanded={isSearchOptionsOpen}
                    onClick={() => setIsSearchOptionsOpen((prev) => !prev)}
                    disabled={isBusy}
                    className={`h-7 px-2 rounded-lg border text-[11px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 focus:outline-none focus-visible:ring-1 focus-visible:ring-accent ${
                      isSearchOptionsOpen || hasNonDefaultSearchOptions
                        ? 'bg-accent-tint border-accent-border text-accent'
                        : 'bg-canvas border-subtle text-ink-muted hover:text-ink hover:border-strong'
                    }`}
                    title="Configure match mode (Hybrid / Exact / Regex), clickable filter operators, and Repo Groups"
                  >
                    <SlidersHorizontal
                      size={13}
                      weight={isSearchOptionsOpen || hasNonDefaultSearchOptions ? 'duotone' : 'regular'}
                      className="shrink-0"
                    />
                    <span>Options</span>
                    {effectiveSearchMode !== 'hybrid' && (
                      <span className="px-1 rounded bg-warn-tint text-warn border border-warn-border font-mono text-[10px] capitalize">
                        {effectiveSearchMode}
                      </span>
                    )}
                    {effectiveScopeMode === 'all' && (
                      <span
                        data-testid="options-all-repos-badge"
                        className="px-1 rounded bg-accent-tint text-accent border border-accent-border font-mono text-[10px]"
                      >
                        All Repos
                      </span>
                    )}
                  </button>

                  {activeGroup && effectiveScopeMode !== 'all' && (
                    <button
                      type="button"
                      data-testid="composer-active-group-pill"
                      onClick={() => onOpenRepoGroups?.()}
                      disabled={isBusy || !onOpenRepoGroups}
                      className="h-7 px-2 rounded-lg bg-accent-tint border border-accent-border text-accent hover:bg-accent-tint-hover text-[11px] font-mono flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
                      title={`Searching group "${activeGroup.name}" (${activeGroup.repoIds.join(', ')}). Click to manage Repo Groups.`}
                    >
                      <Stack size={13} weight="duotone" className="shrink-0" />
                      <span className="max-w-[130px] truncate">
                        {activeGroup.name} ({activeGroup.repoIds.length})
                      </span>
                    </button>
                  )}
                </>
              )}

              {effectiveMode === 'chat' && !isSlmReady && !isSlmLoading && (
                <div
                  data-testid="general-chat-slm-notice"
                  className="flex items-center gap-1.5 text-[11px] text-warn"
                >
                  <span>Needs local AI model</span>
                  {onLoadWebLLM && (
                    <button
                      type="button"
                      data-testid="composer-load-slm-btn"
                      onClick={onLoadWebLLM}
                      className="px-2 h-6 rounded-md bg-accent-tint hover:bg-accent-tint-hover border border-accent-border text-accent font-mono text-[11px] font-medium cursor-pointer transition-colors emil-press"
                    >
                      Load {selectedModelLabel}
                    </button>
                  )}
                </div>
              )}

              {isSlmLoading && (
                <div
                  data-testid="webllm-loading-banner"
                  role="status"
                  aria-live="polite"
                  className="hidden sm:flex items-center gap-1.5 text-[11px] font-mono text-accent truncate"
                >
                  <CircleNotch size={13} weight="bold" className="animate-spin shrink-0" />
                  <span className="truncate">
                    Loading {selectedModelLabel} ({clampedPct}%) &mdash; code search stays ready
                  </span>
                </div>
              )}
            </div>

            {/* Right: Shortcut Hint + Submit / Stop */}
            <div className="flex items-center gap-2 shrink-0">
              {!input && !isBusy && (
                <kbd
                  data-testid="chat-focus-shortcut"
                  className="hidden sm:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono bg-canvas text-ink-muted border border-subtle rounded select-none"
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
                  className="h-8 px-3 rounded-lg bg-danger-solid hover:bg-danger-solid-hover focus-visible:ring-2 focus-visible:ring-danger text-on-solid font-medium text-xs flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer emil-press focus:outline-none"
                >
                  <Stop size={13} weight="fill" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="chat-send-btn"
                  disabled={!input.trim()}
                  onClick={() => handleSubmit()}
                  className={`h-8 px-3 rounded-lg disabled:bg-elevated disabled:text-ink-muted disabled:opacity-60 disabled:cursor-not-allowed text-on-solid font-medium text-xs flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer emil-press focus:outline-none ${
                    effectiveMode === 'chat'
                      ? 'bg-ok-solid hover:bg-ok-solid-hover focus-visible:ring-2 focus-visible:ring-ok'
                      : 'bg-accent-solid hover:bg-accent-solid-hover focus-visible:ring-2 focus-visible:ring-accent'
                  }`}
                >
                  <PaperPlaneRight size={13} weight="fill" />
                  <span>{effectiveMode === 'chat' ? 'Ask AI' : isSlmReady ? 'Ask Code' : 'Search'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </form>
    </div>
  );
};
