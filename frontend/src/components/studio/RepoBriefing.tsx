import React from 'react';
import { ArrowUpRight, Code, FolderPlus, Stack } from '@phosphor-icons/react';
import { RepoGroup, RepositoryItem, WebLLMLoadingStatus } from '../../types';
import { buildRepoStarterQueries } from '../../utils/repoSuggestions';
import { LocalEngineIcon, StrataIcon } from '../icons/StudioIcons';

export interface RepoBriefingProps {
  activeRepo?: RepositoryItem | null;
  activeGroup?: RepoGroup | null;
  webLLMStatus: WebLLMLoadingStatus;
  selectedModelLabel: string;
  onSelectPrompt: (query: string) => void;
  onOpenConnectRepo: () => void;
  onOpenFiles: () => void;
  onOpenAtlas: () => void;
  onLoadWebLLM: () => void;
  disabled?: boolean;
}

function extractManifestSummary(manifest?: string | null): string | null {
  if (!manifest) return null;
  const lines = manifest
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('- ') && !l.startsWith('* '));
  return lines[0] || null;
}

function extractManifestComponents(manifest?: string | null): string[] {
  if (!manifest) return [];
  return manifest
    .split('\n')
    .filter((line) => line.trim().startsWith('- '))
    .map((line) => line.replace(/^-\s*`?([A-Za-z0-9_.]+)`?.*/, '$1').trim())
    .filter((comp) => comp.length > 1 && !comp.includes(' '))
    .slice(0, 5);
}

export const RepoBriefing: React.FC<RepoBriefingProps> = ({
  activeRepo,
  activeGroup,
  webLLMStatus,
  selectedModelLabel,
  onSelectPrompt,
  onOpenConnectRepo,
  onOpenFiles: _onOpenFiles,
  onOpenAtlas,
  onLoadWebLLM,
  disabled = false,
}) => {
  const starters = buildRepoStarterQueries(
    activeRepo?.id,
    activeRepo?.name,
    activeRepo?.manifest
  );
  const summaryLine = extractManifestSummary(activeRepo?.manifest);
  const coreComponents = extractManifestComponents(activeRepo?.manifest);

  if (!activeRepo && !activeGroup) {
    return (
      <div
        data-testid="studio-empty-briefing"
        className="w-full max-w-3xl mx-auto px-4 sm:px-6 py-12 flex flex-col items-start justify-center"
      >
        <h1 className="text-2xl font-semibold tracking-tight text-ink mb-2">
          Connect a Repository
        </h1>
        <p className="text-sm text-ink-secondary leading-relaxed mb-6">
          Search code, inspect definitions, and explore call graphs locally.
        </p>

        <div className="flex flex-wrap items-center gap-2.5 mb-8">
          <button
            type="button"
            data-testid="briefing-connect-repo-btn"
            onClick={onOpenConnectRepo}
            className="px-4 h-9 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-on-solid text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent emil-press"
          >
            <FolderPlus size={16} weight="duotone" />
            <span>Connect or Index Repository</span>
          </button>

          {webLLMStatus === 'unloaded' && (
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
        </div>

        <div className="w-full border-t border-subtle pt-5">
          <p className="text-xs font-medium text-ink-muted mb-3">Quick Start</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {starters.map((prompt) => (
              <button
                key={prompt}
                type="button"
                data-testid="briefing-starter-btn"
                disabled={disabled}
                onClick={() => onSelectPrompt(prompt)}
                className="group text-left px-3.5 py-2.5 rounded-xl bg-panel hover:bg-elevated border border-subtle hover:border-accent-border text-xs text-ink-secondary hover:text-ink flex items-center justify-between gap-2 transition-colors cursor-pointer disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent emil-press"
              >
                <span className="truncate">{prompt}</span>
                <ArrowUpRight
                  size={14}
                  weight="regular"
                  className="text-ink-muted group-hover:text-accent shrink-0 transition-colors"
                />
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="studio-repo-briefing"
      className="w-full max-w-3xl mx-auto px-4 sm:px-6 py-8 sm:py-10 flex flex-col"
    >
      {/* Repository or Group Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <h1 className="text-2xl font-semibold tracking-tight text-ink flex items-center gap-2.5">
          {activeGroup && <Stack size={22} weight="duotone" className="text-accent shrink-0" />}
          <span>{activeGroup ? activeGroup.name : activeRepo?.name}</span>
        </h1>
        <div className="flex items-center flex-wrap gap-2 text-[11px] font-mono text-ink-secondary">
          {activeGroup ? (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-accent-tint border border-accent-border text-accent">
              <span>{activeGroup.repoIds.length} repositories in group</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-panel border border-subtle text-ink-secondary">
              <Code size={13} weight="duotone" className="text-accent" />
              <span className="tabular-nums">{activeRepo?.chunksCount ?? 0} definitions</span>
            </span>
          )}
        </div>
      </div>

      {activeGroup ? (
        <div className="flex flex-wrap items-center gap-1.5 mb-5">
          <span className="text-xs text-ink-muted mr-1">Repositories:</span>
          {activeGroup.repoIds.map((rid) => (
            <span
              key={rid}
              className="px-2 py-0.5 rounded-md bg-panel border border-subtle text-xs font-mono text-accent"
            >
              {rid}
            </span>
          ))}
        </div>
      ) : (
        <p className="text-sm text-ink-secondary leading-relaxed mb-5">
          {summaryLine ||
            activeRepo?.description ||
            `Indexed codebase at ${activeRepo?.path}. Search code, inspect definitions, or explore call dependencies.`}
        </p>
      )}

      {/* Core Components Strip (from Architecture Manifest when indexed) */}
      {!activeGroup && coreComponents.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 mb-5">
          <span className="text-xs text-ink-muted mr-1">Core components:</span>
          {coreComponents.map((comp) => (
            <button
              key={comp}
              type="button"
              onClick={() => onSelectPrompt(`/search Explain ${comp}`)}
              disabled={disabled}
              className="px-2 py-0.5 rounded-md bg-panel hover:bg-accent-tint border border-subtle hover:border-accent-border text-xs font-mono text-accent transition-colors cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-accent"
            >
              {comp}
            </button>
          ))}
        </div>
      )}

      {/* Primary Visual Action */}
      <div className="flex flex-wrap items-center gap-2 mb-7">
        <button
          type="button"
          data-testid="briefing-open-atlas-btn"
          onClick={onOpenAtlas}
          className="px-3.5 h-8 rounded-lg bg-panel hover:bg-accent-tint border border-accent-border text-accent text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent emil-press"
        >
          <StrataIcon size={15} active />
          <span>Explore 3D Strata</span>
        </button>
      </div>

      {/* Starter Research Prompts */}
      <div className="border-t border-subtle pt-5">
        <div className="flex items-center justify-between mb-3">
          <span className="text-xs font-medium text-ink-muted">Suggested Queries</span>
          <button
            type="button"
            data-testid="briefing-overview-btn"
            disabled={disabled}
            onClick={() => onSelectPrompt('/overview')}
            className="text-xs font-mono text-accent hover:text-accent-strong cursor-pointer transition-colors disabled:opacity-40"
          >
            Run /overview &rarr;
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {starters.map((prompt) => (
            <button
              key={prompt}
              type="button"
              data-testid="briefing-starter-btn"
              disabled={disabled}
              onClick={() => onSelectPrompt(prompt)}
              className="group text-left px-3.5 py-2.5 rounded-xl bg-panel hover:bg-elevated border border-subtle hover:border-accent-border text-xs text-ink-secondary hover:text-ink flex items-center justify-between gap-2 transition-colors cursor-pointer disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent emil-press"
            >
              <span className="leading-snug">{prompt}</span>
              <ArrowUpRight
                size={14}
                weight="regular"
                className="text-ink-muted group-hover:text-accent shrink-0 transition-colors"
              />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
