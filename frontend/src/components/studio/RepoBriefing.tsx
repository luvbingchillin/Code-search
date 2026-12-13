import React from 'react';
import { ArrowSquareOut, CircleNotch, Code, Compass, FolderPlus, Stack, Star, X } from '@phosphor-icons/react';
import { RepoGroup, RepositoryItem, SearchMatcherMode, WebLLMLoadingStatus } from '../../types';
import { LocalEngineIcon, StrataIcon } from '../icons/StudioIcons';

export interface RepoBriefingProps {
  activeRepo?: RepositoryItem | null;
  activeGroup?: RepoGroup | null;
  webLLMStatus: WebLLMLoadingStatus;
  webLLMProgress?: number;
  isWebGPUSupported?: boolean;
  selectedModelLabel: string;
  onSelectPrompt: (query: string, options?: { searchMode?: SearchMatcherMode }) => void;
  onOpenConnectRepo: () => void;
  onDisconnectRepo?: () => void;
  onOpenFiles: () => void;
  onOpenAtlas: () => void;
  onLoadWebLLM: () => void;
  disabled?: boolean;
}

export const RepoBriefing: React.FC<RepoBriefingProps> = ({
  activeRepo,
  activeGroup,
  webLLMStatus,
  webLLMProgress = 0,
  isWebGPUSupported = true,
  selectedModelLabel,
  onSelectPrompt,
  onOpenConnectRepo,
  onDisconnectRepo,
  onOpenFiles: _onOpenFiles,
  onOpenAtlas,
  onLoadWebLLM,
  disabled = false,
}) => {
  const clampedPct = Math.min(100, Math.max(0, Math.round(webLLMProgress)));
  if (!activeRepo && !activeGroup) {
    return (
      <div
        data-testid="studio-empty-briefing"
        className="w-full max-w-2xl mx-auto px-4 sm:px-6 py-16 flex flex-col items-start justify-center"
      >
        <h1 className="text-2xl font-semibold tracking-tight text-ink mb-2">
          CodeSeek
        </h1>
        <p className="text-sm text-ink-secondary leading-relaxed mb-6">
          Search local or public GitHub repositories, inspect call graphs, or run local AI in your browser.
        </p>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            data-testid="briefing-connect-repo-btn"
            onClick={onOpenConnectRepo}
            className="px-4 h-9 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-on-solid text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent emil-press"
          >
            <FolderPlus size={16} weight="duotone" />
            <span>Connect Repository</span>
          </button>

          {webLLMStatus === 'unloaded' && isWebGPUSupported && (
            <button
              type="button"
              data-testid="briefing-load-slm-btn"
              onClick={onLoadWebLLM}
              className="px-3.5 h-9 rounded-lg bg-panel hover:bg-elevated border border-subtle hover:border-strong text-ink text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent emil-press"
            >
              <LocalEngineIcon size={15} className="text-accent" />
              <span>Load {selectedModelLabel}</span>
            </button>
          )}
          {webLLMStatus === 'loading' && (
            <span
              data-testid="briefing-loading-slm-pill"
              role="status"
              className="px-3.5 h-9 rounded-lg bg-accent-tint border border-accent-border text-accent text-xs font-mono font-medium inline-flex items-center gap-2 tabular-nums"
            >
              <CircleNotch size={14} weight="bold" className="animate-spin shrink-0" />
              <span>Loading {selectedModelLabel} ({clampedPct}%)</span>
            </span>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="studio-repo-briefing"
      className="w-full max-w-2xl mx-auto px-4 sm:px-6 py-16 flex flex-col items-start justify-center"
    >
      {/* Compact Active Context Pill */}
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-panel border border-subtle text-xs font-mono text-ink">
          {activeGroup ? (
            <Stack size={13} weight="duotone" className="text-accent shrink-0" />
          ) : (
            <Code size={13} weight="duotone" className="text-accent shrink-0" />
          )}
          <span className="font-semibold">{activeGroup ? activeGroup.name : activeRepo?.name}</span>
          <span className="text-ink-muted tabular-nums">
            {activeGroup
              ? `· ${activeGroup.repoIds.length} repos`
              : `· ${activeRepo?.chunksCount ?? 0} defs`}
          </span>
          {onDisconnectRepo && (
            <button
              type="button"
              data-testid="briefing-disconnect-repo-btn"
              onClick={onDisconnectRepo}
              aria-label="Disconnect repository"
              title="Disconnect active repository"
              className="-mr-1 w-6 h-6 rounded-full flex items-center justify-center text-ink-muted hover:text-ink hover:bg-elevated transition-colors cursor-pointer"
            >
              <X size={12} weight="bold" />
            </button>
          )}
        </span>

        {!activeGroup && activeRepo?.github_meta && (
          <>
            {activeRepo.github_meta.stars > 0 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-panel border border-subtle text-[11px] font-mono text-warn tabular-nums">
                <Star size={11} weight="fill" />
                <span>{activeRepo.github_meta.stars.toLocaleString()}</span>
              </span>
            )}
            <a
              href={activeRepo.github_meta.html_url}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="briefing-github-link"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-panel hover:bg-elevated border border-subtle hover:border-accent-border text-[11px] font-mono text-accent transition-colors"
            >
              <span>GitHub</span>
              <ArrowSquareOut size={11} weight="bold" />
            </a>
          </>
        )}
      </div>

      <p className="text-sm text-ink-secondary leading-relaxed mb-5">
        Ask a question below, inspect definitions in the Code Map, or run an architectural overview.
      </p>

      {/* Clean Single-Row Quick Actions */}
      <div className="flex flex-wrap items-center gap-2">
        {webLLMStatus === 'unloaded' && isWebGPUSupported && (
          <button
            type="button"
            data-testid="briefing-load-slm-btn"
            onClick={onLoadWebLLM}
            className="px-3.5 h-8 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-on-solid text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent emil-press"
          >
            <LocalEngineIcon size={14} className="text-on-solid" />
            <span>Load {selectedModelLabel}</span>
          </button>
        )}
        {webLLMStatus === 'loading' && (
          <span
            data-testid="briefing-loading-slm-pill"
            role="status"
            className="px-3 h-8 rounded-lg bg-accent-tint border border-accent-border text-accent text-xs font-mono font-medium inline-flex items-center gap-1.5 tabular-nums"
          >
            <CircleNotch size={13} weight="bold" className="animate-spin shrink-0" />
            <span>Loading {selectedModelLabel} ({clampedPct}%)</span>
          </span>
        )}

        <button
          type="button"
          data-testid="briefing-open-atlas-btn"
          onClick={onOpenAtlas}
          className="px-3 h-8 rounded-lg bg-panel hover:bg-accent-tint border border-subtle hover:border-accent-border text-ink-secondary hover:text-accent text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent emil-press"
        >
          <StrataIcon size={14} active />
          <span>Explore Code Map</span>
        </button>

        <button
          type="button"
          data-testid="briefing-overview-btn"
          disabled={disabled}
          onClick={() => onSelectPrompt('/overview', { searchMode: 'hybrid' })}
          className="px-3 h-8 rounded-lg bg-panel hover:bg-elevated border border-subtle hover:border-strong text-ink-secondary hover:text-ink text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent emil-press"
        >
          <Compass size={14} weight="duotone" className="text-accent" />
          <span>Run /overview</span>
        </button>
      </div>
    </div>
  );
};
