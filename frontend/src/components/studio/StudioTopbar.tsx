import React, { useEffect, useState } from 'react';
import {
  ArrowCounterClockwise,
  CaretDown,
  Check,
  CircleNotch,
  Folder,
  FolderOpen,
  Moon,
  SidebarSimple,
  Stack,
  Sun,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import {
  AgentStatus,
  InspectorMode,
  RepoGroup,
  RepositoryItem,
  UseNemoIRReturn,
  UseWebLLMReturn,
} from '../../types';
import { ThemeMode } from '../../hooks/useTheme';
import { apiClient as defaultApiClient, HealthResponse } from '../../services/apiClient';
import { formatBytesCompact, getCuratedProfile, getSlmShortLabel } from '../../utils/slmCatalog';
import { BrandMarkIcon, LocalEngineIcon } from '../icons/StudioIcons';

export interface StudioTopbarProps {
  webLLM: UseWebLLMReturn;
  nemoIR?: UseNemoIRReturn;
  agentStatus: AgentStatus;
  activeRepo?: RepositoryItem | null;
  activeGroup?: RepoGroup | null;
  healthRefreshTrigger?: number;
  apiClient?: { getHealth: (options?: { signal?: AbortSignal }) => Promise<HealthResponse> };
  onBackendHealthChange?: (healthy: boolean) => void;
  isFilesOpen?: boolean;
  onToggleFiles?: () => void;
  inspectorMode?: InspectorMode;
  onSelectInspectorMode?: (mode: Exclude<InspectorMode, 'closed'>) => void;
  hasConversation?: boolean;
  onClearSession?: () => void;
  onOpenConnectRepo?: () => void;
  onOpenModelManager?: () => void;
  theme?: ThemeMode;
  onToggleTheme?: () => void;
}

export const StudioTopbar: React.FC<StudioTopbarProps> = ({
  webLLM,
  nemoIR,
  agentStatus,
  activeRepo,
  activeGroup,
  healthRefreshTrigger = 0,
  apiClient: apiClientProp,
  onBackendHealthChange,
  isFilesOpen = false,
  onToggleFiles,
  inspectorMode = 'closed',
  onSelectInspectorMode,
  hasConversation = false,
  onClearSession,
  onOpenConnectRepo,
  onOpenModelManager,
  theme = 'dark',
  onToggleTheme,
}) => {
  const client = apiClientProp ?? defaultApiClient;
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [isBackendHealthy, setIsBackendHealthy] = useState<boolean>(false);
  const [confirmingReset, setConfirmingReset] = useState<boolean>(false);

  const isBusy =
    agentStatus.state === 'Thinking' ||
    agentStatus.state === 'Searching AST' ||
    agentStatus.state === 'Synthesizing';

  const isInspectorOpen = inspectorMode !== 'closed';

  useEffect(() => {
    if (!confirmingReset) return;
    const timer = window.setTimeout(() => setConfirmingReset(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmingReset]);

  useEffect(() => {
    if (!hasConversation) setConfirmingReset(false);
  }, [hasConversation]);

  const checkHealth = React.useCallback(async () => {
    try {
      const resp = await client.getHealth();
      const healthy = Boolean(resp && (resp.status === 'healthy' || resp.status === 'ok'));
      setHealth(resp);
      setIsBackendHealthy(healthy);
      onBackendHealthChange?.(healthy);
    } catch {
      setHealth(null);
      setIsBackendHealthy(false);
      onBackendHealthChange?.(false);
    }
  }, [client, onBackendHealthChange]);

  useEffect(() => {
    let isMounted = true;
    const run = async () => {
      try {
        const resp = await client.getHealth();
        if (!isMounted) return;
        const healthy = Boolean(resp && (resp.status === 'healthy' || resp.status === 'ok'));
        setHealth(resp);
        setIsBackendHealthy(healthy);
        onBackendHealthChange?.(healthy);
      } catch {
        if (!isMounted) return;
        setHealth(null);
        setIsBackendHealthy(false);
        onBackendHealthChange?.(false);
      }
    };
    void run();
    return () => {
      isMounted = false;
    };
  }, [client, healthRefreshTrigger, activeRepo, onBackendHealthChange]);

  const isWebGPUUnsupported = !webLLM.isWebGPUSupported && webLLM.status === 'error';

  const getWebLLMStatusStyle = () => {
    if (isWebGPUUnsupported) {
      return 'text-ink-secondary border-subtle bg-panel';
    }
    switch (webLLM.status) {
      case 'ready':
        return 'text-ok border-ok-border bg-ok-tint';
      case 'loading':
        return 'text-warn border-warn-border bg-warn-tint';
      case 'error':
        return 'text-danger border-danger-border bg-danger-tint';
      case 'unloaded':
      default:
        return 'text-ink-secondary border-subtle bg-panel hover:bg-elevated hover:border-strong';
    }
  };

  const getWebLLMIcon = () => {
    if (isWebGPUUnsupported) {
      return <LocalEngineIcon size={14} className="text-ink-muted shrink-0" />;
    }
    if (webLLM.status === 'loading') {
      return <CircleNotch size={14} weight="bold" className="text-warn animate-spin shrink-0" />;
    }
    if (webLLM.status === 'error') {
      return <WarningCircle size={14} weight="duotone" className="text-danger shrink-0" />;
    }
    return (
      <LocalEngineIcon
        size={14}
        active={webLLM.status === 'ready'}
        className={webLLM.status === 'ready' ? 'text-ok shrink-0' : 'text-accent shrink-0'}
      />
    );
  };

  const getWebLLMLabel = () => {
    if (isWebGPUUnsupported) return 'No WebGPU';
    if (webLLM.status === 'ready') return 'Ready';
    if (webLLM.status === 'unloaded') return 'Idle';
    if (webLLM.status === 'loading') {
      const clampedPct = Math.min(100, Math.max(0, Math.round(webLLM.progress)));
      return clampedPct > 0 ? `${clampedPct}%` : 'Loading';
    }
    return webLLM.status;
  };

  const slmTooltip = (() => {
    const activeLabel = getSlmShortLabel(webLLM.currentModel);
    const curated = getCuratedProfile(webLLM.currentModel);
    const sizeStr = curated ? ` (~${formatBytesCompact(curated.estimatedDownloadBytes)})` : '';
    if (isWebGPUUnsupported) {
      return 'WebGPU is unavailable in this browser (deterministic AST retrieval remains active). Open Local AI Models.';
    }
    if (webLLM.status === 'unloaded') {
      return `Local SLM idle (${activeLabel}${sizeStr}${webLLM.modelFit ? ` · ${webLLM.modelFit.message}` : ''}). Click to open Local AI Models.`;
    }
    if (webLLM.status === 'ready') {
      return `Local SLM ready (${activeLabel} on WebGPU${nemoIR?.provenance?.irSha256 ? ` · NemoIR ${nemoIR.provenance.irSha256.slice(0, 12)}` : ''}). Click to manage or unload.`;
    }
    return (
      webLLM.progressText ||
      (webLLM.error
        ? `Error${webLLM.classifiedError ? ` (${webLLM.classifiedError.phase})` : ''}: ${webLLM.error}. Click to manage.`
        : 'Open Local AI Models')
    );
  })();

  const handleToggleInspector = () => {
    if (!onSelectInspectorMode) return;
    if (isInspectorOpen) {
      onSelectInspectorMode(inspectorMode);
    } else {
      onSelectInspectorMode('source');
    }
  };

  return (
    <header
      data-testid="studio-topbar"
      className="h-12 bg-chrome border-b border-subtle px-3 sm:px-4 flex items-center justify-between gap-2 select-none shrink-0 z-20"
    >
      {/* Left Zone: Brand + Repository Trigger + Safe Session Reset */}
      <div className="flex items-center gap-2 min-w-0">
        <div className="w-7 h-7 rounded-lg bg-panel border border-accent-border text-accent flex items-center justify-center shrink-0">
          <BrandMarkIcon size={15} />
        </div>
        <span className="font-semibold text-ink tracking-tight text-sm font-sans whitespace-nowrap hidden sm:inline">
          CodeSeek
        </span>

        {onOpenConnectRepo && (
          <button
            type="button"
            data-testid="connect-repo-btn"
            onClick={onOpenConnectRepo}
            className="flex items-center gap-1.5 px-2.5 h-7 rounded-md bg-panel hover:bg-elevated border border-subtle hover:border-strong text-xs text-ink transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent emil-press whitespace-nowrap min-w-0"
            title={
              activeGroup
                ? `Active repository group: ${activeGroup.name} (${activeGroup.repoIds.join(', ')}). Click to switch repo or manage groups.`
                : activeRepo
                ? `Active repository: ${activeRepo.name} (${activeRepo.chunksCount ?? 0} definitions). Click to switch or index.`
                : 'Connect or index a repository'
            }
          >
            {activeGroup ? (
              <Stack size={14} weight="duotone" className="text-accent shrink-0" />
            ) : activeRepo ? (
              <FolderOpen size={14} weight="duotone" className="text-accent shrink-0" />
            ) : (
              <Folder size={14} weight="regular" className="text-accent shrink-0" />
            )}
            <span className="font-medium max-w-[110px] sm:max-w-[160px] truncate">
              {activeGroup ? activeGroup.name : activeRepo ? activeRepo.name : 'Connect Repo'}
            </span>
            {activeGroup && (
              <span
                data-testid="active-group-count-badge"
                className="hidden md:inline-block px-1.5 py-0.2 rounded bg-accent-tint text-[11px] font-mono text-accent border border-accent-border"
              >
                {activeGroup.repoIds.length} repos
              </span>
            )}
          </button>
        )}

        {hasConversation && onClearSession && !isBusy && (
          confirmingReset ? (
            <div
              data-testid="clear-chat-confirm-group"
              className="flex items-center gap-1 px-1.5 h-7 rounded-md bg-danger-tint border border-danger-border text-xs shrink-0"
            >
              <button
                type="button"
                data-testid="confirm-clear-chat-btn"
                onClick={() => {
                  setConfirmingReset(false);
                  onClearSession();
                }}
                className="inline-flex items-center gap-1 px-1.5 h-5 rounded bg-danger-solid hover:bg-danger-solid-hover text-on-solid font-medium text-[11px] cursor-pointer transition-colors"
              >
                <Check size={11} weight="bold" />
                <span>Reset</span>
              </button>
              <button
                type="button"
                data-testid="cancel-clear-chat-btn"
                onClick={() => setConfirmingReset(false)}
                aria-label="Cancel session reset"
                className="w-5 h-5 rounded flex items-center justify-center text-danger hover:bg-panel cursor-pointer transition-colors"
              >
                <X size={12} weight="bold" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              data-testid="clear-chat-btn"
              onClick={() => setConfirmingReset(true)}
              className="h-7 px-2 rounded-md text-ink-muted hover:text-ink hover:bg-elevated border border-transparent hover:border-subtle text-xs flex items-center gap-1 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent emil-press shrink-0"
              title="Start a fresh research session"
              aria-label="New session"
            >
              <ArrowCounterClockwise size={14} weight="regular" />
              <span className="hidden xl:inline">New Session</span>
            </button>
          )
        )}
      </div>

      {/* Center Zone: Single-Source Panel Toggles (Files Rail + Inspector Drawer) */}
      <div
        data-testid="studio-workspace-switcher"
        role="group"
        aria-label="Studio workspace panels"
        className="hidden md:flex items-center gap-1 p-0.5 rounded-lg bg-canvas border border-subtle shrink-0"
      >
        {onToggleFiles && (
          <button
            type="button"
            data-testid="toggle-files-rail-btn"
            aria-pressed={isFilesOpen}
            onClick={onToggleFiles}
            className={`h-7 px-2.5 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent emil-press ${
              isFilesOpen
                ? 'bg-accent-tint text-accent border border-accent-border'
                : 'text-ink-muted hover:text-ink border border-transparent'
            }`}
            title="Toggle repository files & symbols (Ctrl+\)"
          >
            <SidebarSimple size={14} weight={isFilesOpen ? 'duotone' : 'regular'} className="shrink-0" />
            <span>Files</span>
          </button>
        )}

        {onSelectInspectorMode && (
          <button
            type="button"
            data-testid="toggle-source-inspector-btn"
            aria-pressed={isInspectorOpen}
            onClick={handleToggleInspector}
            className={`h-7 px-2.5 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent emil-press ${
              isInspectorOpen
                ? 'bg-accent-tint text-accent border border-accent-border'
                : 'text-ink-muted hover:text-ink border border-transparent'
            }`}
            title="Toggle Evidence Inspector — Source & 3D Strata (Ctrl+E)"
          >
            <SidebarSimple
              size={14}
              weight={isInspectorOpen ? 'duotone' : 'regular'}
              className="shrink-0 -scale-x-100"
            />
            <span>Inspector</span>
          </button>
        )}
      </div>

      {/* Right Zone: Backend Status + Safe Unified SLM Button + Theme Switcher */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          data-testid="backend-health-pill"
          onClick={checkHealth}
          className={`hidden md:flex items-center gap-1.5 px-2 h-7 rounded-md border text-[11px] font-mono select-none whitespace-nowrap cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
            isBackendHealthy
              ? 'bg-panel hover:bg-elevated text-ink-secondary border-subtle'
              : 'bg-warn-tint text-warn border-warn-border'
          }`}
          title={
            isBackendHealthy
              ? `Local backend connected at localhost:8000 (${health?.total_chunks ?? 0} indexed chunks in LanceDB). Click to refresh.`
              : 'Backend API offline — start local FastAPI server (localhost:8000). Click to retry.'
          }
        >
          <span
            data-testid="backend-health-dot"
            className={`w-2 h-2 rounded-full shrink-0 ${
              isBackendHealthy ? 'bg-ok' : 'bg-warn'
            }`}
          />
          <span data-testid="backend-health-label" className="font-medium tabular-nums">
            {isBackendHealthy ? `API · ${health?.total_chunks ?? 0}` : 'API Offline'}
          </span>
        </button>

        {/* Safe Unified Local SLM Trigger (Always accessible on mobile & desktop, opens Model Manager) */}
        <button
          type="button"
          data-testid="model-picker-btn"
          onClick={onOpenModelManager}
          aria-label={`Local AI Model: ${getSlmShortLabel(webLLM.currentModel)} (${getWebLLMLabel()})`}
          className={`flex items-center gap-1.5 px-2 sm:px-2.5 h-7 rounded-md border text-[11px] transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent emil-press whitespace-nowrap ${getWebLLMStatusStyle()}`}
          title={slmTooltip}
        >
          {getWebLLMIcon()}
          <span className="hidden sm:inline font-mono font-semibold text-ink">
            {getSlmShortLabel(webLLM.currentModel)}
          </span>
          <span
            data-testid="webllm-status-badge"
            className="font-mono text-[10.5px] font-medium"
          >
            <span className="sr-only">SLM: </span>
            {getWebLLMLabel()}
          </span>
          <CaretDown size={11} weight="bold" className="text-ink-muted shrink-0 hidden sm:inline" />
        </button>

        {onToggleTheme && (
          <button
            type="button"
            data-testid="theme-toggle-btn"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="w-7 h-7 rounded-md bg-panel hover:bg-elevated border border-subtle hover:border-strong text-ink-secondary hover:text-accent flex items-center justify-center transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent emil-press shrink-0"
          >
            {theme === 'dark' ? (
              <Sun size={15} weight="regular" />
            ) : (
              <Moon size={15} weight="regular" />
            )}
          </button>
        )}
      </div>
    </header>
  );
};
