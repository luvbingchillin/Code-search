import React from 'react';
import {
  Cpu,
  Sparkles,
  AlertCircle,
  Loader2,
  FolderCode,
  FolderTree,
  FileCode2,
  Boxes,
  Zap,
  ChevronDown,
  RotateCcw,
  Layers,
  Sun,
  Moon,
} from 'lucide-react';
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
  const [health, setHealth] = React.useState<HealthResponse | null>(null);
  const [isBackendHealthy, setIsBackendHealthy] = React.useState<boolean>(false);

  const isBusy =
    agentStatus.state === 'Thinking' ||
    agentStatus.state === 'Searching AST' ||
    agentStatus.state === 'Synthesizing';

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

  React.useEffect(() => {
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
      return 'text-slate-300 border-slate-700/80 bg-slate-900/90';
    }
    switch (webLLM.status) {
      case 'ready':
        return 'text-emerald-300 border-emerald-500/40 bg-emerald-950/40';
      case 'loading':
        return 'text-amber-300 border-amber-500/40 bg-amber-950/40';
      case 'error':
        return 'text-rose-300 border-rose-500/40 bg-rose-950/40';
      case 'unloaded':
      default:
        return 'text-slate-300 border-slate-700/80 bg-slate-900/90';
    }
  };

  const getWebLLMIcon = () => {
    if (isWebGPUUnsupported) {
      return <Cpu className="w-3.5 h-3.5 text-slate-400" />;
    }
    if (webLLM.status === 'loading') {
      return <Loader2 className="w-3.5 h-3.5 text-amber-400 animate-spin" />;
    }
    if (webLLM.status === 'error') {
      return <AlertCircle className="w-3.5 h-3.5 text-rose-400" />;
    }
    return (
      <Cpu
        className={`w-3.5 h-3.5 ${webLLM.status === 'ready' ? 'text-emerald-400' : 'text-slate-400'}`}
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

  return (
    <header
      data-testid="studio-topbar"
      className="h-12 bg-[#090d16] border-b border-slate-800/80 px-3 sm:px-4 flex items-center justify-between gap-2 select-none shrink-0 z-20"
    >
      {/* Left Zone: Brand + Repository Trigger + Reset Session */}
      <div className="flex items-center space-x-2 min-w-0">
        <div className="w-7 h-7 rounded-lg bg-[#070a12] border border-sky-500/35 flex items-center justify-center shrink-0">
          <svg viewBox="0 0 100 100" className="w-3.5 h-3.5" aria-hidden="true">
            <path
              d="M30 38 L18 50 L30 62 M70 38 L82 50 L70 62 M58 28 L42 72"
              stroke="#38bdf8"
              strokeWidth="8"
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
            <circle cx="80" cy="20" r="9" fill="#38bdf8" />
          </svg>
        </div>
        <span className="font-semibold text-slate-100 tracking-tight text-sm font-sans whitespace-nowrap hidden sm:inline">
          CodeSeek AI
        </span>

        {onOpenConnectRepo && (
          <button
            type="button"
            data-testid="connect-repo-btn"
            onClick={onOpenConnectRepo}
            className="flex items-center space-x-1.5 px-2.5 h-7 rounded-md bg-[#0c111d] hover:bg-[#121929] border border-slate-700/80 text-xs text-slate-200 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 emil-press whitespace-nowrap min-w-0"
            title={
              activeGroup
                ? `Active repository group: ${activeGroup.name} (${activeGroup.repoIds.join(', ')}). Click to switch repo or manage groups.`
                : activeRepo
                ? `Active repository: ${activeRepo.name} (${activeRepo.chunksCount ?? 0} definitions). Click to switch or index.`
                : 'Connect or index a repository'
            }
          >
            {activeGroup ? (
              <Layers className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            ) : (
              <FolderCode className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            )}
            <span className="font-medium max-w-[120px] sm:max-w-[160px] truncate">
              {activeGroup ? activeGroup.name : activeRepo ? activeRepo.name : 'Connect Repo'}
            </span>
            {activeGroup && (
              <span
                data-testid="active-group-count-badge"
                className="hidden md:inline-block px-1.5 py-0.2 rounded bg-sky-950/80 text-[11px] font-mono text-sky-300 border border-sky-500/40"
              >
                {activeGroup.repoIds.length} repos
              </span>
            )}
          </button>
        )}

        {hasConversation && onClearSession && !isBusy && (
          <button
            type="button"
            data-testid="clear-chat-btn"
            onClick={onClearSession}
            className="h-7 px-2 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800/80 border border-transparent hover:border-slate-700/80 text-xs flex items-center space-x-1 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 emil-press shrink-0"
            title="Start fresh research session"
            aria-label="New session"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">New Session</span>
          </button>
        )}
      </div>

      {/* Center Zone: Contextual Workspace Surface Toggles */}
      <div
        data-testid="studio-workspace-switcher"
        role="group"
        aria-label="Studio workspace panels"
        className="hidden md:flex items-center space-x-1 p-0.5 rounded-lg bg-[#070a12] border border-slate-800/90 shrink-0"
      >
        {onToggleFiles && (
          <button
            type="button"
            data-testid="toggle-files-rail-btn"
            aria-pressed={isFilesOpen}
            onClick={onToggleFiles}
            className={`h-7 px-2.5 rounded-md text-xs font-medium flex items-center space-x-1.5 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 emil-press ${
              isFilesOpen
                ? 'bg-sky-950/80 text-sky-300 border border-sky-500/40'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
            title="Toggle repository file & symbol rail (Ctrl+\)"
          >
            <FolderTree className="w-3.5 h-3.5 shrink-0" />
            <span>Files</span>
          </button>
        )}

        {onSelectInspectorMode && (
          <>
            <button
              type="button"
              data-testid="toggle-source-inspector-btn"
              aria-pressed={inspectorMode === 'source'}
              onClick={() => onSelectInspectorMode('source')}
              className={`h-7 px-2.5 rounded-md text-xs font-medium flex items-center space-x-1.5 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 emil-press ${
                inspectorMode === 'source'
                  ? 'bg-sky-950/80 text-sky-300 border border-sky-500/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
              title="Toggle Source Evidence Inspector (Ctrl+E)"
            >
              <FileCode2 className="w-3.5 h-3.5 shrink-0" />
              <span>Source</span>
            </button>

            <button
              type="button"
              data-testid="toggle-atlas-inspector-btn"
              aria-pressed={inspectorMode === 'strata'}
              onClick={() => onSelectInspectorMode('strata')}
              className={`h-7 px-2.5 rounded-md text-xs font-medium flex items-center space-x-1.5 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 emil-press ${
                inspectorMode === 'strata'
                  ? 'bg-sky-950/80 text-sky-300 border border-sky-500/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
              title="Toggle 3D Strata Architecture Atlas"
            >
              <Boxes className="w-3.5 h-3.5 shrink-0" />
              <span>3D Atlas</span>
            </button>
          </>
        )}
      </div>

      {/* Right Zone: Backend Status + Local WebGPU SLM Control Cluster */}
      <div className="flex items-center space-x-2 shrink-0">
        <button
          type="button"
          data-testid="backend-health-pill"
          onClick={checkHealth}
          className={`hidden md:flex items-center space-x-1.5 px-2 h-7 rounded-md border text-[11px] font-mono select-none whitespace-nowrap cursor-pointer transition-colors hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
            isBackendHealthy
              ? 'bg-[#0c111d] text-slate-300 border-slate-800'
              : 'bg-amber-950/50 text-amber-300 border-amber-600/60'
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
              isBackendHealthy ? 'bg-emerald-400' : 'bg-amber-400'
            }`}
          />
          <span data-testid="backend-health-label" className="font-medium tabular-nums">
            {isBackendHealthy ? `API · ${health?.total_chunks ?? 0}` : 'API Offline'}
          </span>
        </button>

        {/* Local SLM Engine + Model Picker Cluster */}
        <div className="flex items-center space-x-1 p-0.5 rounded-lg bg-[#070a12] border border-slate-800 shrink-0">
          <button
            type="button"
            data-testid="webllm-load-toggle-btn"
            onClick={() => {
              if (webLLM.status === 'unloaded' || webLLM.status === 'error') {
                void webLLM.loadModel();
              } else if (webLLM.status === 'ready' && typeof webLLM.unload === 'function') {
                void webLLM.unload();
              }
            }}
            disabled={webLLM.status === 'loading'}
            className={`flex items-center space-x-1.5 px-2 h-6 rounded-md border text-[11px] transition-colors cursor-pointer disabled:cursor-wait hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 emil-press whitespace-nowrap ${getWebLLMStatusStyle()}`}
            title={(() => {
              const activeLabel = getSlmShortLabel(webLLM.currentModel);
              const curated = getCuratedProfile(webLLM.currentModel);
              const sizeStr = curated ? ` (~${formatBytesCompact(curated.estimatedDownloadBytes)})` : '';
              if (isWebGPUUnsupported) {
                return 'WebGPU is unavailable in this browser (deterministic AST retrieval remains active).';
              }
              if (webLLM.status === 'unloaded') {
                return `Local SLM idle (AST search active${webLLM.modelFit ? ` • ${webLLM.modelFit.message}` : ''}). Click to load ${activeLabel}${sizeStr} onto WebGPU.`;
              }
              if (webLLM.status === 'ready') {
                return `Local SLM ready (${activeLabel} on WebGPU${nemoIR?.provenance?.irSha256 ? ` • NemoIR ${nemoIR.provenance.irSha256.slice(0, 12)}` : ''}). Click to unload.`;
              }
              return (
                webLLM.progressText ||
                (webLLM.error
                  ? `Error${webLLM.classifiedError ? ` (${webLLM.classifiedError.phase})` : ''}: ${webLLM.error}`
                  : 'Local WebLLM Engine Status')
              );
            })()}
          >
            {getWebLLMIcon()}
            <span className="hidden sm:inline text-slate-400 font-medium">SLM:</span>
            <span className="font-mono font-semibold">{getWebLLMLabel()}</span>
            {webLLM.status === 'unloaded' && (
              <span className="hidden sm:inline-block ml-0.5 px-1.5 rounded bg-sky-950/70 text-sky-300 text-[10px] font-mono border border-sky-700/40">
                Load
              </span>
            )}
          </button>

          <button
            type="button"
            data-testid="model-picker-btn"
            onClick={onOpenModelManager}
            className="hidden sm:flex items-center space-x-1 px-2 h-6 rounded-md bg-[#0c111d] hover:bg-[#121929] border border-slate-800 text-[11px] text-slate-200 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 emil-press whitespace-nowrap"
            title={`Selected local SLM: ${webLLM.currentModel ?? 'Qwen2.5-Coder 1.5B'}. Choose models, inspect GPU fit, or manage cache.`}
          >
            {webLLM.currentModel?.includes('0.5B') ? (
              <Zap className="w-3 h-3 text-amber-400 shrink-0" />
            ) : (
              <Sparkles className="w-3 h-3 text-sky-400 shrink-0" />
            )}
            <span
              className={`font-mono font-semibold ${
                webLLM.currentModel?.includes('0.5B') ? 'text-amber-300' : 'text-sky-300'
              }`}
            >
              {getSlmShortLabel(webLLM.currentModel)}
            </span>
            <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
          </button>
        </div>

        {onToggleTheme && (
          <button
            type="button"
            data-testid="theme-toggle-btn"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="w-7 h-7 rounded-md bg-[#0c111d] hover:bg-[#121929] border border-slate-800 text-slate-300 hover:text-sky-300 flex items-center justify-center transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 emil-press shrink-0"
          >
            {theme === 'dark' ? (
              <Sun className="w-3.5 h-3.5" />
            ) : (
              <Moon className="w-3.5 h-3.5" />
            )}
          </button>
        )}
      </div>
    </header>
  );
};
