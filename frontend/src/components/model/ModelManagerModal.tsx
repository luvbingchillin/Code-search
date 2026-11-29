import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  HardDrive,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type { ModelFitAssessment, ModelFitCategory, WebLlmModelInfo } from '@nemoir/web-runtime';
import { UseWebLLMReturn } from '../../types';
import {
  CURATED_SLM_PROFILES,
  DEFAULT_MODEL,
  formatBytesCompact,
  formatVramMb,
  getCuratedProfile,
  isReasoningSlm,
  resolveModelTokenBudget,
} from '../../utils/slmCatalog';

interface ModelManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  webLLM: UseWebLLMReturn;
}

const FIT_BADGE_META: Record<
  ModelFitCategory,
  { label: string; className: string }
> = {
  recommended: {
    label: 'Recommended',
    className: 'bg-emerald-950/60 text-emerald-300 border-emerald-600/60',
  },
  likely_ok: {
    label: 'Likely OK',
    className: 'bg-sky-950/60 text-sky-300 border-sky-600/60',
  },
  needs_download: {
    label: 'Large Download',
    className: 'bg-amber-950/60 text-amber-300 border-amber-600/60',
  },
  oversized_vram: {
    label: 'High VRAM Risk',
    className: 'bg-rose-950/60 text-rose-300 border-rose-600/60',
  },
  missing_feature: {
    label: 'Missing GPU Feature',
    className: 'bg-rose-950/60 text-rose-300 border-rose-600/60',
  },
  buffer_limit: {
    label: 'Buffer Limit Exceeded',
    className: 'bg-rose-950/60 text-rose-300 border-rose-600/60',
  },
  unknown: {
    label: 'Download Required',
    className: 'bg-slate-800 text-slate-300 border-slate-700',
  },
};

export const ModelManagerModal: React.FC<ModelManagerModalProps> = ({
  isOpen,
  onClose,
  webLLM,
}) => {
  const [showAllModels, setShowAllModels] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [busyModelId, setBusyModelId] = useState<string | null>(null);
  const [isClearingAll, setIsClearingAll] = useState(false);

  const { refreshCatalogAndCache } = webLLM;

  useEffect(() => {
    if (!isOpen) {
      setConfirmClearAll(false);
      return;
    }
    void refreshCatalogAndCache?.();
  }, [isOpen, refreshCatalogAndCache]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const cachedSet = useMemo(() => {
    const set = new Set<string>(webLLM.cachedModels ?? []);
    if (webLLM.status === 'ready' && webLLM.currentModel) {
      set.add(webLLM.currentModel);
    }
    return set;
  }, [webLLM.cachedModels, webLLM.currentModel, webLLM.status]);

  const displayedCatalog = useMemo<WebLlmModelInfo[]>(() => {
    const liveCatalog = webLLM.models ?? [];
    const liveById = new Map(liveCatalog.map((m) => [m.modelId, m]));

    const curatedEntries: WebLlmModelInfo[] = CURATED_SLM_PROFILES.map((profile) => {
      const live = liveById.get(profile.modelId);
      return {
        modelId: profile.modelId,
        label: profile.displayName,
        vramRequiredMb: live?.vramRequiredMb ?? profile.vramRequiredMb,
        lowResourceRequired: live?.lowResourceRequired ?? profile.lowResourceRequired,
        requiredFeatures: live?.requiredFeatures ?? profile.requiredFeatures,
        supportsFunctionCalling: live?.supportsFunctionCalling ?? false,
        estimatedDownloadBytes: live?.estimatedDownloadBytes ?? profile.estimatedDownloadBytes,
      };
    });

    let combined: WebLlmModelInfo[];
    if (!showAllModels) {
      combined = curatedEntries;
    } else {
      const seen = new Set(curatedEntries.map((m) => m.modelId));
      const extras = liveCatalog.filter((m) => !seen.has(m.modelId));
      combined = [...curatedEntries, ...extras];
    }

    const q = searchTerm.trim().toLowerCase();
    if (!q) return combined;

    return combined.filter((m) => {
      const profile = getCuratedProfile(m.modelId);
      return (
        m.modelId.toLowerCase().includes(q) ||
        m.label.toLowerCase().includes(q) ||
        Boolean(profile?.roleBadge.toLowerCase().includes(q)) ||
        Boolean(profile?.summary.toLowerCase().includes(q))
      );
    });
  }, [webLLM.models, showAllModels, searchTerm]);

  const cachedEntries = useMemo(
    () => displayedCatalog.filter((m) => cachedSet.has(m.modelId)),
    [displayedCatalog, cachedSet]
  );

  const availableEntries = useMemo(
    () => displayedCatalog.filter((m) => !cachedSet.has(m.modelId)),
    [displayedCatalog, cachedSet]
  );

  if (!isOpen) return null;

  const activeModelId = webLLM.currentModel || DEFAULT_MODEL;
  const storageAvailable = webLLM.deviceCapabilities?.storage.available ?? null;
  const clampedProgress = Math.min(100, Math.max(0, Math.round(webLLM.progress)));

  const handleLoadOrSwitch = async (modelId: string) => {
    setBusyModelId(modelId);
    try {
      await webLLM.loadModel(modelId);
    } catch {
      // Classified failure state renders inside the modal banner
    } finally {
      setBusyModelId(null);
    }
  };

  const handleSelectTarget = async (modelId: string) => {
    if (webLLM.selectModel) {
      await webLLM.selectModel(modelId);
    } else {
      await webLLM.loadModel(modelId);
    }
  };

  const handleDeleteCache = async (modelId: string) => {
    setBusyModelId(modelId);
    try {
      await webLLM.deleteModelCache?.(modelId);
    } finally {
      setBusyModelId(null);
    }
  };

  const handleRetryLoad = async (cleanCache: boolean) => {
    const failedTarget = webLLM.classifiedError?.modelId || activeModelId;
    setBusyModelId(failedTarget);
    try {
      if (webLLM.retryLoad) {
        await webLLM.retryLoad(failedTarget, { cleanCache, freshWorker: true });
      } else {
        await webLLM.loadModel(failedTarget);
      }
    } catch {
      // Handled in error state banner
    } finally {
      setBusyModelId(null);
    }
  };

  const handleConfirmClearAll = async () => {
    setIsClearingAll(true);
    try {
      await webLLM.clearAllModelCaches?.();
    } finally {
      setIsClearingAll(false);
      setConfirmClearAll(false);
    }
  };

  const renderModelRow = (item: WebLlmModelInfo, isCached: boolean) => {
    const profile = getCuratedProfile(item.modelId);
    const fit: ModelFitAssessment | null =
      webLLM.getModelFit?.(item.modelId) ??
      (item.modelId === activeModelId ? webLLM.modelFit ?? null : null);
    const budget = resolveModelTokenBudget(item.modelId, false);
    const isActiveTarget = activeModelId === item.modelId;
    const isLoadedActive =
      isActiveTarget && (webLLM.status === 'ready' || webLLM.status === 'generating');
    const isThisLoading =
      (webLLM.status === 'loading' && isActiveTarget) || busyModelId === item.modelId;

    const estBytes = item.estimatedDownloadBytes ?? 0;
    const safetyMargin = estBytes > 0 ? Math.max(512 * 1024 * 1024, Math.round(estBytes * 0.2)) : 0;
    const lowStorageWarning =
      !isCached &&
      storageAvailable !== null &&
      estBytes > 0 &&
      storageAvailable < estBytes + safetyMargin;

    const fitBadge = fit ? FIT_BADGE_META[fit.category] : null;
    const isReasoning = isReasoningSlm(item.modelId);

    return (
      <div
        key={item.modelId}
        data-testid={`model-card-${item.modelId}`}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          e.currentTarget.style.setProperty('--mouse-x', `${e.clientX - rect.left}px`);
          e.currentTarget.style.setProperty('--mouse-y', `${e.clientY - rect.top}px`);
        }}
        className={`p-3.5 rounded-xl border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 emil-spotlight ${
          isLoadedActive
            ? 'bg-sky-950/25 border-sky-500/60 shadow-sm shadow-sky-950/30'
            : isActiveTarget
            ? 'bg-slate-950/90 border-sky-700/60'
            : 'bg-slate-950/70 border-slate-800 hover:border-slate-700'
        }`}
      >
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-xs text-slate-100">
              {profile?.displayName ?? item.label}
            </span>

            {profile && (
              <span className="px-1.5 py-0.5 rounded bg-slate-800 text-sky-300 border border-slate-700 text-[10px] font-mono">
                {profile.roleBadge}
              </span>
            )}

            {isLoadedActive && (
              <span
                data-testid={`model-active-badge-${item.modelId}`}
                className="inline-flex items-center space-x-1 px-1.5 py-0.5 rounded-full bg-emerald-950/70 text-emerald-300 border border-emerald-600/60 text-[10px] font-mono"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                <span>Loaded</span>
              </span>
            )}

            {!isLoadedActive && isActiveTarget && (
              <span className="px-1.5 py-0.5 rounded-full bg-slate-800 text-sky-300 border border-sky-700/50 text-[10px] font-mono">
                Selected
              </span>
            )}

            {isCached && (
              <span className="px-1.5 py-0.5 rounded-full bg-emerald-950/40 text-emerald-300 border border-emerald-700/50 text-[10px] font-mono">
                Cached
              </span>
            )}

            {fitBadge && (
              <span
                data-testid={`model-fit-badge-${item.modelId}`}
                title={fit?.message}
                className={`px-1.5 py-0.5 rounded-full border text-[10px] font-mono ${fitBadge.className}`}
              >
                {fitBadge.label}
              </span>
            )}

            {isReasoning && (
              <span
                title="Emits <think> traces; output token cap is expanded and think tags are sanitized."
                className="px-1.5 py-0.5 rounded bg-amber-950/50 text-amber-300 border border-amber-700/60 text-[10px] font-mono"
              >
                Reasoning &lt;think&gt;
              </span>
            )}
          </div>

          <p className="text-[11px] font-mono text-slate-400 truncate">{item.modelId}</p>

          {profile?.summary && (
            <p className="text-[11px] text-slate-300/90 leading-snug">{profile.summary}</p>
          )}

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-[10px] font-mono text-slate-400">
            <span>{formatVramMb(item.vramRequiredMb)}</span>
            {estBytes > 0 && <span>· ~{formatBytesCompact(estBytes)} download</span>}
            <span>· {budget.contextWindowSize} ctx</span>
            <span>· {budget.maxPromptTokens} AST token cap</span>
          </div>

          {lowStorageWarning && (
            <div
              data-testid={`storage-warning-${item.modelId}`}
              className="mt-1 inline-flex items-center space-x-1.5 px-2 py-1 rounded bg-amber-950/40 border border-amber-700/60 text-[11px] text-amber-300"
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-400" />
              <span>
                Only ~{formatBytesCompact(storageAvailable)} storage free (needs ~
                {formatBytesCompact(estBytes + safetyMargin)} with margin).
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center space-x-2 shrink-0 self-end sm:self-center">
          {isCached && webLLM.deleteModelCache && (
            <button
              type="button"
              data-testid={`delete-model-cache-${item.modelId}`}
              disabled={isThisLoading || webLLM.status === 'loading'}
              onClick={() => handleDeleteCache(item.modelId)}
              aria-label={`Delete cached weights for ${item.modelId}`}
              title="Delete cached shards from browser storage"
              className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-rose-950/70 hover:border-rose-700/60 hover:text-rose-200 border border-slate-700 text-slate-300 text-xs transition-colors flex items-center space-x-1 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed emil-press"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Delete</span>
            </button>
          )}

          {!isLoadedActive && (
            <button
              type="button"
              data-testid={`select-load-model-${item.modelId}`}
              disabled={webLLM.status === 'loading' || !webLLM.isWebGPUSupported}
              onClick={() => handleLoadOrSwitch(item.modelId)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center space-x-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed emil-press ${
                isCached
                  ? 'bg-sky-600 hover:bg-sky-500 text-white shadow-xs'
                  : 'bg-slate-800 hover:bg-sky-700 text-slate-100 border border-slate-700 hover:border-sky-500/60'
              }`}
            >
              {isThisLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : isCached ? (
                <Zap className="w-3.5 h-3.5 text-sky-200" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>
                {webLLM.status === 'ready'
                  ? 'Switch'
                  : isCached
                  ? 'Load Cached'
                  : 'Download & Load'}
              </span>
            </button>
          )}

          {isLoadedActive && (
            <button
              type="button"
              data-testid={`unload-active-model-${item.modelId}`}
              onClick={() => webLLM.unload()}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-emerald-700/60 text-xs font-medium transition-colors cursor-pointer emil-press"
            >
              Unload
            </button>
          )}

          {!isLoadedActive && !isActiveTarget && webLLM.status === 'unloaded' && (
            <button
              type="button"
              data-testid={`set-default-model-${item.modelId}`}
              onClick={() => handleSelectTarget(item.modelId)}
              className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-700 text-xs transition-colors cursor-pointer emil-press"
              title="Set as target model without starting download yet"
            >
              Select
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      data-testid="model-manager-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="model-manager-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4"
    >
      <div className="relative w-full max-w-3xl rounded-2xl bg-slate-900 border border-slate-700/80 shadow-2xl p-6 text-slate-100 flex flex-col space-y-4 max-h-[90vh] overflow-hidden">
        {/* Modal Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center space-x-3">
            <div className="w-9 h-9 rounded-xl bg-slate-950 border border-slate-700/80 flex items-center justify-center text-sky-400 shadow-inner">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h3
                id="model-manager-modal-title"
                className="text-base font-semibold text-slate-100 font-sans flex flex-wrap items-center gap-2"
              >
                <span>Edge SLM Model Manager</span>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-slate-800 text-sky-300 border border-slate-700">
                  @nemoir/web-runtime
                </span>
              </h3>
              <p className="text-xs text-slate-400">
                Select, cache, and switch local WebGPU language models inside a dedicated Web Worker
              </p>
            </div>
          </div>

          <button
            type="button"
            data-testid="close-model-manager-modal-btn"
            onClick={onClose}
            aria-label="Close model manager modal"
            className="text-slate-400 hover:text-slate-200 transition-colors p-1.5 min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Hardware & Storage Telemetry Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] font-mono">
          <div className="px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 flex items-center space-x-2">
            <Cpu
              className={`w-3.5 h-3.5 shrink-0 ${
                webLLM.isWebGPUSupported ? 'text-emerald-400' : 'text-rose-400'
              }`}
            />
            <span className="text-slate-300 truncate">
              {!webLLM.isWebGPUSupported
                ? 'WebGPU Unavailable'
                : webLLM.deviceCapabilities?.webgpu.adapterInfo || 'WebGPU Hardware Active'}
            </span>
          </div>

          <div className="px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 flex items-center space-x-2">
            <HardDrive className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span className="text-slate-300 truncate">
              {storageAvailable !== null
                ? `Storage Free: ~${formatBytesCompact(storageAvailable)}`
                : 'Browser OPFS / IndexedDB Cache'}
            </span>
          </div>

          <div className="px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 flex items-center space-x-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="text-slate-300 truncate">
              {cachedSet.size} {cachedSet.size === 1 ? 'model' : 'models'} cached locally
            </span>
          </div>
        </div>

        {/* Active Download / Init Progress */}
        {webLLM.status === 'loading' && (
          <div
            data-testid="model-loading-progress-banner"
            className="p-3 rounded-xl bg-amber-950/30 border border-amber-700/60 space-y-2 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center space-x-2 text-amber-200 min-w-0">
                <Loader2 className="w-4 h-4 animate-spin text-amber-400 shrink-0" />
                <span className="font-mono truncate">{webLLM.progressText}</span>
              </div>
              <div className="flex items-center space-x-2 shrink-0">
                <span className="font-mono text-amber-300 font-semibold">{clampedProgress}%</span>
                <button
                  type="button"
                  onClick={() => webLLM.unload()}
                  className="px-2 py-0.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 text-[11px] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
            <div className="w-full h-1.5 rounded-full bg-slate-950 overflow-hidden border border-slate-800">
              <div
                className="h-full bg-amber-400 transition-all duration-200"
                style={{ width: `${clampedProgress}%` }}
              />
            </div>
          </div>
        )}

        {/* Load Failure & Corrupt Cache Recovery Banner */}
        {(webLLM.status === 'error' || webLLM.classifiedError) && (
          <div
            data-testid="model-error-recovery-banner"
            className="p-3 rounded-xl bg-rose-950/40 border border-rose-700/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
          >
            <div className="space-y-0.5 min-w-0">
              <div className="font-semibold text-rose-200 flex items-center space-x-1.5">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>
                  Model Load Failed
                  {webLLM.classifiedError ? ` (${webLLM.classifiedError.phase})` : ''}
                </span>
              </div>
              <p className="text-[11px] text-rose-300/90 break-words">
                {webLLM.classifiedError?.message || webLLM.error}
              </p>
            </div>
            <div className="flex items-center space-x-2 shrink-0">
              <button
                type="button"
                data-testid="retry-model-load-btn"
                onClick={() => handleRetryLoad(false)}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs flex items-center space-x-1 cursor-pointer emil-press"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry</span>
              </button>
              <button
                type="button"
                data-testid="clean-cache-retry-btn"
                onClick={() => handleRetryLoad(true)}
                className="px-2.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-600 text-white text-xs font-medium flex items-center space-x-1 cursor-pointer emil-press"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clean Cache &amp; Retry</span>
              </button>
            </div>
          </div>
        )}

        {/* Search & Catalog Toggle Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              data-testid="search-models-input"
              aria-label="Filter SLMs by name, role, or model ID"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filter SLMs by name, role, or model ID..."
              className="w-full bg-slate-950 border border-slate-700/80 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-200 placeholder-slate-400 focus:outline-hidden focus:border-sky-500"
            />
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={showAllModels}
            data-testid="toggle-all-models-btn"
            onClick={() => setShowAllModels((prev) => !prev)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap emil-press ${
              showAllModels
                ? 'bg-sky-700/80 border-sky-500/70 text-white'
                : 'bg-slate-950 border-slate-700/80 text-slate-300 hover:border-slate-600'
            }`}
          >
            {showAllModels
              ? `Showing All WebLLM (${displayedCatalog.length})`
              : `Show all WebLLM models (${webLLM.models?.length ?? CURATED_SLM_PROFILES.length})`}
          </button>
        </div>

        {/* Grouped Catalog */}
        <div className="flex-1 overflow-y-auto space-y-4 pr-1 min-h-[260px]">
          {displayedCatalog.length === 0 ? (
            <div className="text-center py-10 bg-slate-950/60 rounded-xl border border-slate-800 text-xs text-slate-400">
              No models match &ldquo;{searchTerm}&rdquo;.
            </div>
          ) : (
            <>
              {cachedEntries.length > 0 && (
                <section data-testid="model-group-cached" className="space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-emerald-300">
                    <span>Cached Locally ({cachedEntries.length})</span>
                    <span className="text-slate-400">Instant startup</span>
                  </div>
                  <div className="space-y-2">
                    {cachedEntries.map((item) => renderModelRow(item, true))}
                  </div>
                </section>
              )}

              {availableEntries.length > 0 && (
                <section data-testid="model-group-available" className="space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-slate-400">
                    <span>
                      {showAllModels
                        ? `Available Models (${availableEntries.length})`
                        : `Curated Coding SLMs (${availableEntries.length})`}
                    </span>
                    <span>100% local download</span>
                  </div>
                  <div className="space-y-2">
                    {availableEntries.map((item) => renderModelRow(item, false))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>

        {/* Footer Controls */}
        <div className="pt-3 flex flex-wrap justify-between items-center gap-2 border-t border-slate-800 text-xs">
          <div className="flex items-center space-x-2">
            {webLLM.clearAllModelCaches && cachedSet.size > 0 && (
              <>
                {!confirmClearAll ? (
                  <button
                    type="button"
                    data-testid="clear-all-models-btn"
                    onClick={() => setConfirmClearAll(true)}
                    disabled={isClearingAll || webLLM.status === 'loading'}
                    className="px-3 py-1.5 rounded-lg bg-slate-950 hover:bg-rose-950/50 border border-slate-700 hover:border-rose-700/60 text-slate-300 hover:text-rose-200 text-xs transition-colors flex items-center space-x-1.5 cursor-pointer disabled:opacity-50 emil-press"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Clear All Cached Models</span>
                  </button>
                ) : (
                  <div className="flex items-center space-x-1.5">
                    <button
                      type="button"
                      data-testid="confirm-clear-all-models-btn"
                      onClick={handleConfirmClearAll}
                      disabled={isClearingAll}
                      className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-600 text-white font-medium text-xs transition-colors cursor-pointer"
                    >
                      {isClearingAll ? 'Clearing...' : 'Confirm Clear All'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearAll(false)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="flex items-center space-x-2">
            {webLLM.status === 'ready' && (
              <button
                type="button"
                data-testid="unload-webllm-btn"
                onClick={() => webLLM.unload()}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 text-xs transition-colors cursor-pointer"
              >
                Unload Engine
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium transition-colors cursor-pointer emil-press"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
