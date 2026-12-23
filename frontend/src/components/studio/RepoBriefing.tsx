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
  onOpenModelManager?: () => void;
  disabled?: boolean;
}

function parseManifestOverview(manifest?: string): {
  summaryLine: string | null;
  components: string[];
} {
  if (!manifest) return { summaryLine: null, components: [] };
  const lines = manifest
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  let summaryLine: string | null = null;
  const components: string[] = [];

  for (const line of lines) {
    if (line.startsWith('- ')) {
      const cleaned = line.slice(2).split(/[(:—–-]/)[0].trim();
      if (cleaned && cleaned.length <= 42 && !components.includes(cleaned)) {
        components.push(cleaned);
      }
      continue;
    }
    if (
      !summaryLine &&
      !line.startsWith('#') &&
      !/^(core components|key modules|languages|summary|architecture):?$/i.test(line)
    ) {
      summaryLine = line;
    }
  }
  return { summaryLine, components: components.slice(0, 6) };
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
  onOpenModelManager,
  disabled = false,
}) => {
  const clampedPct = Math.min(100, Math.max(0, Math.round(webLLMProgress)));
  const manifestInfo = React.useMemo(
    () => parseManifestOverview(activeRepo?.manifest),
    [activeRepo?.manifest]
  );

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
          Search local or GitHub repositories, trace interactive 2D/3D architecture maps, pin findings to export <code className="font-mono text-xs text-accent">AGENT_CONTEXT.md</code>, or ask questions with local WebGPU AI or Ollama.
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
          {(webLLMStatus === 'unloaded' || webLLMStatus === 'error') && onOpenModelManager && (
            <button
              type="button"
              data-testid="briefing-connect-external-llm-btn"
              onClick={onOpenModelManager}
              className="px-3.5 h-9 rounded-lg bg-panel hover:bg-elevated border border-subtle hover:border-strong text-ink-secondary hover:text-ink text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent emil-press"
            >
              <LocalEngineIcon size={15} className="text-accent" />
              <span>Connect Ollama / API</span>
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
      className="w-full max-w-2xl mx-auto px-4 sm:px-6 py-10 sm:py-14 flex flex-col items-start justify-center"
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

      {!activeGroup && (manifestInfo.summaryLine || manifestInfo.components.length > 0) ? (
        <div
          data-testid="briefing-instant-overview"
          className="w-full rounded-xl bg-panel border border-subtle p-3.5 mb-5 space-y-2.5"
        >
          {manifestInfo.summaryLine && (
            <p className="text-xs sm:text-sm text-ink-secondary leading-relaxed">
              {manifestInfo.summaryLine}
            </p>
          )}
          {manifestInfo.components.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-ink-muted">
                Core Components
              </div>
              <div className="flex flex-wrap gap-1.5">
                {manifestInfo.components.map((comp) => (
                  <button
                    key={comp}
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      onSelectPrompt(`How does ${comp} work?`, { searchMode: 'hybrid' })
                    }
                    className="px-2 py-1 rounded-md bg-canvas hover:bg-accent-tint border border-subtle hover:border-accent-border text-[11px] font-mono text-accent transition-colors cursor-pointer disabled:opacity-40 emil-press"
                  >
                    {comp}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <p className="text-sm text-ink-secondary leading-relaxed mb-5">
          Ask a question below, click any file in the 2D Map, or run an architectural overview.
        </p>
      )}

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
        {!isWebGPUSupported && (webLLMStatus === 'unloaded' || webLLMStatus === 'error') && onOpenModelManager && (
          <button
            type="button"
            data-testid="briefing-connect-external-llm-btn"
            onClick={onOpenModelManager}
            className="px-3.5 h-8 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-on-solid text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent emil-press"
          >
            <LocalEngineIcon size={14} className="text-on-solid" />
            <span>Connect Ollama / API</span>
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
