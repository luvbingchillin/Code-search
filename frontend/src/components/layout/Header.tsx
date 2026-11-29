import React from 'react';
import {
  Cpu,
  Sparkles,
  AlertCircle,
  Loader2,
  FolderCode,
  Zap,
  ChevronDown,
} from 'lucide-react';
import { AgentStatus, UseWebLLMReturn, UseNemoIRReturn, RepositoryItem } from '../../types';
import { apiClient as defaultApiClient, HealthResponse } from '../../services/apiClient';
import { getCuratedProfile, getSlmShortLabel, formatBytesCompact } from '../../utils/slmCatalog';

interface HeaderProps {
  webLLM: UseWebLLMReturn;
  nemoIR?: UseNemoIRReturn;
  agentStatus: AgentStatus;
  activeRepo?: RepositoryItem | null;
  healthRefreshTrigger?: number;
  apiClient?: { getHealth: (options?: { signal?: AbortSignal }) => Promise<HealthResponse> };
  onBackendHealthChange?: (healthy: boolean) => void;
  isChatMinimized?: boolean;
  onToggleChatMinimized?: () => void;
  isCodeMinimized?: boolean;
  onToggleCodeMinimized?: () => void;
  onOpenConnectRepo?: () => void;
  onOpenModelManager?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  webLLM,
  nemoIR,
  activeRepo,
  healthRefreshTrigger = 0,
  apiClient: apiClientProp,
  onBackendHealthChange,
  onOpenConnectRepo,
  onOpenModelManager,
}) => {
  const client = apiClientProp ?? defaultApiClient;
  const [health, setHealth] = React.useState<HealthResponse | null>(null);
  const [isBackendHealthy, setIsBackendHealthy] = React.useState<boolean>(false);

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
    run();
    return () => {
      isMounted = false;
    };
  }, [client, healthRefreshTrigger, activeRepo, onBackendHealthChange]);
  const isWebGPUUnsupported = !webLLM.isWebGPUSupported && webLLM.status === 'error';

  const getWebLLMStatusColor = () => {
    if (isWebGPUUnsupported) {
      return 'text-slate-300 border-slate-700 bg-slate-800/80';
    }
    switch (webLLM.status) {
      case 'ready':
        return 'text-emerald-300 border-emerald-600/70 bg-emerald-950/50';
      case 'loading':
        return 'text-amber-300 border-amber-600/70 bg-amber-950/50';
      case 'error':
        return 'text-rose-300 border-rose-600/70 bg-rose-950/50';
      case 'unloaded':
      default:
        return 'text-slate-300 border-slate-700 bg-slate-800/90';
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
    return <Cpu className={`w-3.5 h-3.5 ${webLLM.status === 'ready' ? 'text-emerald-400' : 'text-slate-400'}`} />;
  };

  const getWebLLMLabel = () => {
    if (isWebGPUUnsupported) return 'No WebGPU';
    if (webLLM.status === 'ready') return 'Ready';
    if (webLLM.status === 'unloaded') return 'Offline';
    if (webLLM.status === 'loading') {
      const clampedPct = Math.min(100, Math.max(0, Math.round(webLLM.progress)));
      return clampedPct > 0 ? `${clampedPct}%` : 'loading';
    }
    return webLLM.status;
  };

  return (
    <header className="h-14 bg-slate-900 border-b border-slate-800 px-3 sm:px-4 flex items-center justify-between gap-2 select-none overflow-hidden">
      <div className="flex items-center space-x-2.5 min-w-0 shrink-0">
        {/* Bespoke CodeSeek AI Bracket-Node Brand Mark */}
        <div className="w-8 h-8 rounded-lg bg-slate-950 border border-sky-500/40 flex items-center justify-center shadow-xs shrink-0">
          <svg viewBox="0 0 100 100" className="w-4 h-4" aria-hidden="true">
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
        <div className="min-w-0">
          <div className="flex items-center space-x-2">
            <span className="font-bold text-slate-100 tracking-tight text-sm sm:text-base font-sans whitespace-nowrap">
              CodeSeek AI
            </span>
            <span className="hidden xl:inline-block text-[11px] px-2 py-0.5 rounded-full bg-slate-800 text-sky-300 border border-slate-700 font-mono font-medium whitespace-nowrap">
              Edge AI v1.0
            </span>
          </div>
          <p className="hidden 2xl:block text-xs text-slate-400 truncate">
            Generative Code Retrieval &amp; Semantic Search Engine
          </p>
        </div>
      </div>

      <div className="flex items-center space-x-1.5 sm:space-x-2 min-w-0">
        {/* Connect / Switch Repository Trigger Button */}
        {onOpenConnectRepo && (
          <button
            type="button"
            data-testid="connect-repo-btn"
            onClick={onOpenConnectRepo}
            className="flex items-center space-x-1.5 px-2.5 min-h-[28px] py-1 rounded-md bg-slate-800/90 hover:bg-slate-700/90 border border-slate-700 text-xs text-slate-200 transition-colors shadow-xs cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 active:scale-95 emil-press whitespace-nowrap shrink-0"
            title={
              activeRepo
                ? `Active Repository: ${activeRepo.name} (${activeRepo.chunksCount ?? 0} code definitions). Click to switch or add.`
                : 'Open pre-indexed repository or index new Python codebase'
            }
          >
            <FolderCode className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span className="font-medium max-w-[105px] sm:max-w-[130px] truncate">
              {activeRepo ? activeRepo.name : 'Repositories'}
            </span>
            {activeRepo && (
              <span className="hidden sm:inline-block px-1.5 py-0.2 rounded bg-slate-900 text-[11px] font-mono text-slate-300 border border-slate-700/60">
                {activeRepo.chunksCount ?? 0}
              </span>
            )}
          </button>
        )}

        {/* Live Backend Health & LanceDB Status Indicator (clickable to retry) */}
        <button
          type="button"
          data-testid="backend-health-pill"
          onClick={checkHealth}
          className={`hidden md:flex items-center space-x-1.5 px-2.5 min-h-[28px] py-1 rounded-md border text-[11px] shadow-xs font-mono select-none whitespace-nowrap shrink-0 cursor-pointer transition-colors hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
            isBackendHealthy
              ? 'bg-emerald-950/50 text-emerald-300 border-emerald-600/70'
              : 'bg-amber-950/50 text-amber-300 border-amber-600/70'
          }`}
          title={
            isBackendHealthy
              ? `Backend API connected at localhost:8000 (${health?.total_chunks ?? 0} indexed chunks in LanceDB). Click to refresh.`
              : 'Backend API offline — start local FastAPI server (localhost:8000). Click to retry.'
          }
        >
          <span
            data-testid="backend-health-dot"
            className={`w-2 h-2 rounded-full shrink-0 ${
              isBackendHealthy ? 'bg-emerald-400' : 'bg-amber-400'
            }`}
          />
          <span data-testid="backend-health-label" className="font-semibold">
            {isBackendHealthy
              ? `API • ${health?.total_chunks ?? 0}`
              : 'API: Offline (Start Backend)'}
          </span>
        </button>

        {/* Unified Local AI Engine Control Cluster (Status + Active Model Picker) */}
        <div className="flex items-center space-x-1 p-0.5 rounded-lg bg-slate-950/90 border border-slate-700/80 shadow-xs shrink-0">
          {/* Interactive WebLLM Engine Badge with Dynamic Progress & Controls */}
          <button
            type="button"
            data-testid="webllm-load-toggle-btn"
            onClick={() => {
              if (webLLM.status === 'unloaded' || webLLM.status === 'error') {
                webLLM.loadModel();
              } else if (webLLM.status === 'ready' && typeof webLLM.unload === 'function') {
                webLLM.unload();
              }
            }}
            disabled={webLLM.status === 'loading'}
            className={`flex items-center space-x-1.5 px-2 min-h-[26px] py-0.5 rounded-md border text-[11px] transition-colors cursor-pointer disabled:cursor-wait hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 active:scale-95 emil-press whitespace-nowrap ${getWebLLMStatusColor()}`}
            title={(() => {
              const activeLabel = getSlmShortLabel(webLLM.currentModel);
              const curated = getCuratedProfile(webLLM.currentModel);
              const sizeStr = curated ? ` (~${formatBytesCompact(curated.estimatedDownloadBytes)})` : '';
              if (isWebGPUUnsupported) {
                return 'WebGPU is unavailable in this browser (deterministic AST analysis remains active).';
              }
              if (webLLM.status === 'unloaded') {
                return `WebLLM is currently offline (deterministic AST summary active${webLLM.modelFit ? ` • ${webLLM.modelFit.message}` : ''}). Click to load ${activeLabel}${sizeStr} for real-time edge AI inference on WebGPU.`;
              }
              if (webLLM.status === 'ready') {
                return `WebLLM ready (${activeLabel} running on WebGPU${nemoIR?.provenance?.irSha256 ? ` • NemoIR IR ${nemoIR.provenance.irSha256.slice(0, 14)}` : ''}). Click to unload.`;
              }
              return (
                webLLM.progressText ||
                (webLLM.error
                  ? `Error${webLLM.classifiedError ? ` (${webLLM.classifiedError.phase})` : ''}: ${webLLM.error}`
                  : 'Local WebLLM Model Status')
              );
            })()}
          >
            {getWebLLMIcon()}
            <span className="hidden sm:inline text-slate-300 font-medium">WebLLM:</span>
            <span className="font-mono font-semibold">{getWebLLMLabel()}</span>
            {webLLM.status === 'unloaded' && (
              <span className="hidden sm:inline-block ml-0.5 px-1.5 py-0.2 rounded bg-sky-950/70 text-sky-300 text-[11px] font-mono border border-sky-700/50">
                Click to Load
              </span>
            )}
          </button>

          {/* Multi-SLM Picker & Cache Manager Trigger */}
          <button
            type="button"
            data-testid="model-picker-btn"
            onClick={onOpenModelManager}
            className="hidden sm:flex items-center space-x-1 px-2 min-h-[26px] py-0.5 rounded-md bg-slate-800/90 hover:bg-slate-700/90 border border-slate-700 text-[11px] text-slate-200 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 active:scale-95 emil-press whitespace-nowrap"
            title={`Selected SLM: ${webLLM.currentModel ?? 'Qwen2.5-Coder 1.5B'}. Click to choose SLMs, inspect hardware fit, or manage browser cache.`}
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
      </div>
    </header>
  );
};
