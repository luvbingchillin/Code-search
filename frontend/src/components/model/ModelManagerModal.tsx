import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowsClockwise,
  CheckCircle,
  CircleNotch,
  DownloadSimple,
  HardDrive,
  MagnifyingGlass,
  Play,
  PlugsConnected,
  Trash,
  Warning,
  X,
} from '@phosphor-icons/react';
import type { ModelFitAssessment, ModelFitCategory, WebLlmModelInfo } from '@nemoir/web-runtime';
import { UseWebLLMReturn } from '../../types';
import type { UseExternalLLMReturn } from '../../hooks/useExternalLLM';
import { EXTERNAL_LLM_PRESETS, type ExternalLlmPreset } from '../../services/externalLlmAdapter';
import {
  CURATED_SLM_PROFILES,
  DEFAULT_MODEL,
  formatBytesCompact,
  formatVramMb,
  getCuratedProfile,
  isReasoningSlm,
  resolveModelTokenBudget,
} from '../../utils/slmCatalog';
import { LocalEngineIcon } from '../icons/StudioIcons';
import { useFocusTrap } from '../../hooks/useFocusTrap';

interface ModelManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  webLLM: UseWebLLMReturn;
  externalLLM?: UseExternalLLMReturn;
}

const FIT_BADGE_META: Record<
  ModelFitCategory,
  { label: string; className: string }
> = {
  recommended: {
    label: 'Recommended',
    className: 'bg-ok-tint text-ok border-ok-border',
  },
  likely_ok: {
    label: 'Likely OK',
    className: 'bg-accent-tint text-accent border-accent-border',
  },
  needs_download: {
    label: 'Large Download',
    className: 'bg-warn-tint text-warn border-warn-border',
  },
  oversized_vram: {
    label: 'High VRAM Risk',
    className: 'bg-danger-tint text-danger border-danger-border',
  },
  missing_feature: {
    label: 'Missing GPU Feature',
    className: 'bg-danger-tint text-danger border-danger-border',
  },
  buffer_limit: {
    label: 'Buffer Limit Exceeded',
    className: 'bg-danger-tint text-danger border-danger-border',
  },
  unknown: {
    label: 'Download Required',
    className: 'bg-elevated text-ink-secondary border-subtle',
  },
};

export const ModelManagerModal: React.FC<ModelManagerModalProps> = ({
  isOpen,
  onClose,
  webLLM,
  externalLLM,
}) => {
  const [providerTab, setProviderTab] = useState<'webgpu' | 'external'>(() =>
    externalLLM?.isActive ? 'external' : 'webgpu'
  );
  const [showAllModels, setShowAllModels] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [confirmDeleteModelId, setConfirmDeleteModelId] = useState<string | null>(null);
  const [busyModelId, setBusyModelId] = useState<string | null>(null);
  const [isClearingAll, setIsClearingAll] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const dialogRef = useFocusTrap<HTMLDivElement>(isOpen, onClose);

  const { refreshCatalogAndCache } = webLLM;
  const isEngineBusy = webLLM.status === 'loading' || webLLM.status === 'generating';

  useEffect(() => {
    if (!isOpen) {
      setConfirmClearAll(false);
      setConfirmDeleteModelId(null);
      setActionError(null);
      return;
    }
    if (externalLLM?.isActive || externalLLM?.needsApiKey) {
      setProviderTab('external');
    }
  }, [isOpen, externalLLM?.isActive, externalLLM?.needsApiKey]);

  // Only trigger WebGPU catalog/cache refresh when the user is actually viewing the Browser GPU tab
  useEffect(() => {
    if (!isOpen || providerTab !== 'webgpu') return;
    void refreshCatalogAndCache?.();
  }, [isOpen, providerTab, refreshCatalogAndCache]);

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
    externalLLM?.deactivateExternal();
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
    setConfirmDeleteModelId(null);
    setBusyModelId(modelId);
    setActionError(null);
    try {
      await webLLM.deleteModelCache?.(modelId);
    } catch (err: any) {
      setActionError(err?.message || `Failed to delete cached weights for ${modelId}.`);
    } finally {
      setBusyModelId(null);
    }
  };

  const handleRetryLoad = async (cleanCache: boolean) => {
    const failedTarget = webLLM.classifiedError?.modelId || activeModelId;
    setBusyModelId(failedTarget);
    setActionError(null);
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
    setActionError(null);
    try {
      await webLLM.clearAllModelCaches?.();
    } catch (err: any) {
      setActionError(err?.message || 'Failed to clear cached model weights.');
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
    const isConfirmingDelete = confirmDeleteModelId === item.modelId;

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
        className={`p-3.5 rounded-xl border transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
          isLoadedActive
            ? 'bg-accent-tint/50 border-accent-border'
            : isActiveTarget
            ? 'bg-canvas border-accent-border'
            : 'bg-canvas border-subtle hover:border-strong'
        }`}
      >
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-xs text-ink">
              {profile?.displayName ?? item.label}
            </span>

            {profile && (
              <span className="px-1.5 py-0.5 rounded bg-panel text-accent border border-subtle text-[10px] font-mono">
                {profile.roleBadge}
              </span>
            )}

            {isLoadedActive && (
              <span
                data-testid={`model-active-badge-${item.modelId}`}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-ok-tint text-ok border border-ok-border text-[10px] font-mono"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-ok" />
                <span>Loaded</span>
              </span>
            )}

            {!isLoadedActive && isActiveTarget && (
              <span className="px-1.5 py-0.5 rounded-full bg-panel text-accent border border-accent-border text-[10px] font-mono">
                Selected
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
                title="Uses extended reasoning; internal thought tags are hidden from the final answer."
                className="px-1.5 py-0.5 rounded bg-warn-tint text-warn border border-warn-border text-[10px] font-mono"
              >
                Reasoning
              </span>
            )}
          </div>

          <p className="text-[11px] font-mono text-ink-muted truncate">{item.modelId}</p>

          {profile?.summary && (
            <p className="text-[11px] text-ink-secondary leading-snug">{profile.summary}</p>
          )}

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-[10px] font-mono text-ink-muted tabular-nums">
            <span>{formatVramMb(item.vramRequiredMb)}</span>
            {estBytes > 0 && <span>· ~{formatBytesCompact(estBytes)} download</span>}
            <span>· {budget.contextWindowSize} ctx</span>
            <span>· {budget.maxPromptTokens} context cap</span>
          </div>

          {lowStorageWarning && (
            <div
              data-testid={`storage-warning-${item.modelId}`}
              className="mt-1 inline-flex items-center gap-1.5 px-2 py-1 rounded bg-warn-tint border border-warn-border text-[11px] text-warn"
            >
              <Warning size={14} weight="duotone" className="shrink-0" />
              <span>
                Only ~{formatBytesCompact(storageAvailable)} storage free (needs ~
                {formatBytesCompact(estBytes + safetyMargin)} with margin).
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
          {isCached && webLLM.deleteModelCache && (
            isConfirmingDelete ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  data-testid={`confirm-delete-model-cache-${item.modelId}`}
                  onClick={() => handleDeleteCache(item.modelId)}
                  className="px-2.5 py-1.5 rounded-lg bg-danger-solid hover:bg-danger-solid-hover text-on-solid text-xs font-medium cursor-pointer"
                >
                  Confirm Delete
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteModelId(null)}
                  aria-label="Cancel delete cached model"
                  className="w-7 h-7 rounded-lg bg-panel hover:bg-elevated border border-subtle text-ink-muted hover:text-ink flex items-center justify-center cursor-pointer"
                >
                  <X size={13} weight="bold" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                data-testid={`delete-model-cache-${item.modelId}`}
                disabled={isThisLoading || isEngineBusy}
                onClick={() => setConfirmDeleteModelId(item.modelId)}
                aria-label={`Delete cached weights for ${item.modelId}`}
                title={
                  webLLM.status === 'generating'
                    ? 'Stop active generation before deleting cached weights'
                    : 'Delete cached shards from browser storage'
                }
                className="px-2.5 py-1.5 rounded-lg bg-panel hover:bg-danger-tint hover:border-danger-border hover:text-danger border border-subtle text-ink-secondary text-xs transition-colors flex items-center gap-1 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed emil-press"
              >
                <Trash size={14} weight="regular" />
                <span className="hidden sm:inline">Delete</span>
              </button>
            )
          )}

          {!isLoadedActive && (
            <button
              type="button"
              data-testid={`select-load-model-${item.modelId}`}
              disabled={isEngineBusy || !webLLM.isWebGPUSupported}
              onClick={() => handleLoadOrSwitch(item.modelId)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed emil-press ${
                isCached
                  ? 'bg-accent-solid hover:bg-accent-solid-hover text-on-solid'
                  : 'bg-panel hover:bg-accent-solid text-ink hover:text-on-solid border border-strong hover:border-accent-solid'
              }`}
            >
              {isThisLoading ? (
                <CircleNotch size={14} weight="bold" className="animate-spin" />
              ) : isCached ? (
                <Play size={13} weight="fill" />
              ) : (
                <DownloadSimple size={14} weight="bold" />
              )}
              <span>
                {webLLM.status === 'ready' || webLLM.status === 'generating'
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
              disabled={webLLM.status === 'generating'}
              onClick={() => webLLM.unload()}
              title={
                webLLM.status === 'generating'
                  ? 'Wait for or stop current generation before unloading'
                  : 'Unload active model from GPU memory'
              }
              className="px-3 py-1.5 rounded-lg bg-panel hover:bg-elevated text-ok border border-ok-border text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed emil-press"
            >
              {webLLM.status === 'generating' ? 'Generating…' : 'Unload'}
            </button>
          )}

          {!isLoadedActive && !isActiveTarget && webLLM.status === 'unloaded' && (
            <button
              type="button"
              data-testid={`set-default-model-${item.modelId}`}
              onClick={() => handleSelectTarget(item.modelId)}
              className="px-2.5 py-1.5 rounded-lg bg-panel hover:bg-elevated text-ink-secondary hover:text-ink border border-subtle text-xs transition-colors cursor-pointer emil-press"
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-backdrop backdrop-blur-xs p-4 emil-backdrop"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="relative w-full max-w-3xl rounded-2xl bg-panel border border-strong studio-shadow-popover p-5 sm:p-6 text-ink flex flex-col space-y-4 max-h-[90vh] overflow-hidden focus:outline-none emil-modal"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between pb-3 border-b border-subtle">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-canvas border border-subtle flex items-center justify-center text-accent shrink-0">
              <LocalEngineIcon size={19} active />
            </div>
            <div className="min-w-0">
              <h3
                id="model-manager-modal-title"
                className="text-base font-semibold text-ink font-sans"
              >
                Local AI Models
              </h3>
              <p className="text-xs text-ink-muted truncate">
                Run browser WebGPU models locally, or connect Ollama / OpenAI-compatible APIs
              </p>
            </div>
          </div>

          <button
            type="button"
            data-testid="close-model-manager-modal-btn"
            onClick={onClose}
            aria-label="Close model manager modal"
            className="text-ink-muted hover:text-ink transition-colors w-8 h-8 flex items-center justify-center rounded-lg hover:bg-elevated cursor-pointer shrink-0"
          >
            <X size={16} weight="bold" />
          </button>
        </div>

        {/* Provider Switcher Tabs: Browser GPU (Default) vs Ollama / OpenAI API */}
        {externalLLM && (
          <div
            role="tablist"
            aria-label="AI Model Provider"
            className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-canvas border border-subtle text-xs shrink-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={providerTab === 'webgpu'}
              data-testid="provider-tab-webgpu"
              onClick={() => setProviderTab('webgpu')}
              className={`h-8 px-3 rounded-lg font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                providerTab === 'webgpu'
                  ? 'bg-accent-tint text-accent border border-accent-border'
                  : 'text-ink-secondary hover:text-ink border border-transparent'
              }`}
            >
              <LocalEngineIcon size={14} active={!externalLLM.isActive} />
              <span>Browser GPU (WebGPU)</span>
              {!externalLLM.isActive && (
                <span className="px-1.5 py-0.5 rounded bg-ok-tint text-ok text-[9.5px] font-mono">
                  Default
                </span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={providerTab === 'external'}
              data-testid="provider-tab-external"
              onClick={() => setProviderTab('external')}
              className={`h-8 px-3 rounded-lg font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                providerTab === 'external'
                  ? 'bg-accent-tint text-accent border border-accent-border'
                  : 'text-ink-secondary hover:text-ink border border-transparent'
              }`}
            >
              <PlugsConnected size={14} weight={externalLLM.isActive ? 'duotone' : 'regular'} />
              <span>Ollama / OpenAI API</span>
              {externalLLM.isActive && (
                <span
                  data-testid="external-provider-active-pill"
                  className="px-1.5 py-0.5 rounded bg-ok-tint text-ok text-[9.5px] font-mono"
                >
                  Active
                </span>
              )}
            </button>
          </div>
        )}

        {externalLLM && providerTab === 'external' ? (
          <div
            data-testid="external-llm-panel"
            className="flex-1 overflow-y-auto space-y-4 pr-1 min-h-[280px]"
          >
            {/* Preset Selector */}
            <div className="space-y-1.5">
              <span className="text-[11px] font-medium text-ink-secondary block">
                Provider Preset
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {(['ollama', 'lmstudio', 'openai', 'custom'] as ExternalLlmPreset[]).map((presetKey) => {
                  const meta = EXTERNAL_LLM_PRESETS[presetKey];
                  const selected = externalLLM.config.preset === presetKey;
                  return (
                    <button
                      key={presetKey}
                      type="button"
                      data-testid={`external-preset-${presetKey}`}
                      onClick={() => externalLLM.selectPreset(presetKey)}
                      className={`px-2.5 py-2 rounded-lg border text-xs font-medium text-left transition-colors cursor-pointer ${
                        selected
                          ? 'bg-accent-tint border-accent-border text-accent'
                          : 'bg-canvas border-subtle text-ink-secondary hover:text-ink hover:border-strong'
                      }`}
                    >
                      {meta.label}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-ink-muted">
                {EXTERNAL_LLM_PRESETS[externalLLM.config.preset].hint}
              </p>
            </div>

            {/* Connection Fields */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label
                  htmlFor="external-llm-base-url"
                  className="text-[11px] font-medium text-ink-secondary block"
                >
                  API Base URL
                </label>
                <input
                  id="external-llm-base-url"
                  data-testid="external-base-url-input"
                  type="text"
                  value={externalLLM.config.baseUrl}
                  onChange={(e) => externalLLM.updateConfig({ baseUrl: e.target.value })}
                  placeholder="http://localhost:11434/v1"
                  className="w-full bg-canvas border border-subtle rounded-lg px-3 py-1.5 text-xs font-mono text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="external-llm-api-key"
                  className="text-[11px] font-medium text-ink-secondary block"
                >
                  API Key <span className="text-ink-muted font-normal">(optional for Ollama / LM Studio)</span>
                </label>
                <input
                  id="external-llm-api-key"
                  data-testid="external-api-key-input"
                  type="password"
                  value={externalLLM.config.apiKey}
                  onChange={(e) => externalLLM.updateConfig({ apiKey: e.target.value })}
                  placeholder={
                    EXTERNAL_LLM_PRESETS[externalLLM.config.preset].requiresKey
                      ? 'sk-...'
                      : 'Leave blank for local server'
                  }
                  className="w-full bg-canvas border border-subtle rounded-lg px-3 py-1.5 text-xs font-mono text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
                />
              </div>
            </div>

            {/* Model Input & Probe */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="external-llm-model"
                  className="text-[11px] font-medium text-ink-secondary"
                >
                  Model Name
                </label>
                <button
                  type="button"
                  data-testid="probe-external-models-btn"
                  disabled={externalLLM.isProbing || !externalLLM.config.baseUrl.trim()}
                  onClick={() => void externalLLM.probeModels()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-canvas hover:bg-elevated border border-subtle hover:border-accent-border text-[11px] font-mono text-accent cursor-pointer disabled:opacity-50 transition-colors"
                >
                  {externalLLM.isProbing ? (
                    <CircleNotch size={12} weight="bold" className="animate-spin" />
                  ) : (
                    <ArrowsClockwise size={12} weight="bold" />
                  )}
                  <span>{externalLLM.isProbing ? 'Testing...' : 'Test & Fetch Models'}</span>
                </button>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  id="external-llm-model"
                  data-testid="external-model-input"
                  type="text"
                  value={externalLLM.config.model}
                  onChange={(e) => externalLLM.updateConfig({ model: e.target.value })}
                  placeholder="qwen2.5-coder:7b"
                  className="flex-1 bg-canvas border border-subtle rounded-lg px-3 py-1.5 text-xs font-mono text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
                />
                {externalLLM.availableModels.length > 0 && (
                  <select
                    data-testid="external-model-select"
                    aria-label="Pick discovered model"
                    value={externalLLM.config.model}
                    onChange={(e) => externalLLM.updateConfig({ model: e.target.value })}
                    className="sm:w-60 bg-canvas border border-accent-border rounded-lg px-2.5 py-1.5 text-xs font-mono text-accent focus:outline-none"
                  >
                    {externalLLM.availableModels.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {externalLLM.probeError && (
                <div
                  data-testid="external-probe-error"
                  className="p-2.5 rounded-lg bg-danger-tint border border-danger-border text-[11px] text-danger"
                >
                  {externalLLM.probeError}
                </div>
              )}

              {!externalLLM.probeError && externalLLM.availableModels.length > 0 && (
                <div
                  data-testid="external-probe-success"
                  className="p-2.5 rounded-lg bg-ok-tint border border-ok-border text-[11px] text-ok flex items-center gap-1.5"
                >
                  <CheckCircle size={14} weight="duotone" className="shrink-0" />
                  <span>
                    Connected — found {externalLLM.availableModels.length}{' '}
                    {externalLLM.availableModels.length === 1 ? 'model' : 'models'}.
                  </span>
                </div>
              )}
            </div>

            {/* Activate / Switch Back Action Card */}
            <div className="p-3.5 rounded-xl bg-canvas border border-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <div className="text-xs font-semibold text-ink">
                  {externalLLM.isActive
                    ? `Active: ${externalLLM.providerBadgeLabel}`
                    : externalLLM.needsApiKey
                    ? `API key needed for ${externalLLM.providerBadgeLabel}`
                    : 'Ready to activate'}
                </div>
                <p className="text-[11px] text-ink-muted">
                  {externalLLM.needsApiKey
                    ? 'Enter your API key above to re-enable this provider. Keys stay in this browser tab only and clear when the tab closes.'
                    : 'Requests route through your local FastAPI server to avoid CORS issues; API keys stay in this browser tab only (cleared when the tab closes).'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {externalLLM.isActive ? (
                  <button
                    type="button"
                    data-testid="switch-back-webgpu-btn"
                    onClick={() => {
                      externalLLM.deactivateExternal();
                      setProviderTab('webgpu');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-panel hover:bg-elevated border border-subtle text-ink-secondary hover:text-ink text-xs font-medium cursor-pointer transition-colors"
                  >
                    Switch to Browser GPU
                  </button>
                ) : (
                  <button
                    type="button"
                    data-testid="activate-external-llm-btn"
                    disabled={
                      !externalLLM.config.baseUrl.trim() ||
                      !externalLLM.config.model.trim() ||
                      (EXTERNAL_LLM_PRESETS[externalLLM.config.preset].requiresKey &&
                        !externalLLM.config.apiKey.trim())
                    }
                    onClick={() => {
                      if (webLLM.status === 'ready' || webLLM.status === 'loading') {
                        void webLLM.unload();
                      }
                      externalLLM.activateExternal();
                    }}
                    className="px-3.5 py-1.5 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-on-solid text-xs font-semibold cursor-pointer disabled:opacity-50 transition-colors emil-press"
                  >
                    Use This Provider
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : (
        <>
        {/* Hardware & Storage Telemetry Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] font-mono">
          <div className="px-3 py-2 rounded-lg bg-canvas border border-subtle flex items-center gap-2">
            <LocalEngineIcon
              size={14}
              active={webLLM.isWebGPUSupported}
              className={`shrink-0 ${webLLM.isWebGPUSupported ? 'text-ok' : 'text-danger'}`}
            />
            <span className="text-ink-secondary truncate">
              {!webLLM.isWebGPUSupported
                ? 'WebGPU Unavailable'
                : webLLM.deviceCapabilities?.webgpu.adapterInfo || 'WebGPU Hardware Active'}
            </span>
          </div>

          <div className="px-3 py-2 rounded-lg bg-canvas border border-subtle flex items-center gap-2">
            <HardDrive size={14} weight="duotone" className="text-accent shrink-0" />
            <span className="text-ink-secondary truncate tabular-nums">
              {storageAvailable !== null
                ? `Storage Free: ~${formatBytesCompact(storageAvailable)}`
                : 'Browser Model Cache'}
            </span>
          </div>

          <div className="px-3 py-2 rounded-lg bg-canvas border border-subtle flex items-center gap-2">
            <CheckCircle size={14} weight="duotone" className="text-ok shrink-0" />
            <span className="text-ink-secondary truncate tabular-nums">
              {cachedSet.size} {cachedSet.size === 1 ? 'model' : 'models'} cached locally
            </span>
          </div>
        </div>

        {/* Active Download / Init Progress */}
        {webLLM.status === 'loading' && (
          <div
            data-testid="model-loading-progress-banner"
            className="p-3 rounded-xl bg-warn-tint border border-warn-border space-y-2 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-warn min-w-0">
                <CircleNotch size={15} weight="bold" className="animate-spin shrink-0" />
                <span className="font-mono truncate">{webLLM.progressText}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="font-mono text-warn font-semibold tabular-nums">{clampedProgress}%</span>
                <button
                  type="button"
                  onClick={() => webLLM.unload()}
                  className="px-2 py-0.5 rounded bg-panel hover:bg-elevated border border-subtle text-ink-secondary text-[11px] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
            <div className="w-full h-1.5 rounded-full bg-canvas overflow-hidden border border-subtle">
              <div
                className="w-full h-full bg-warn-solid origin-left transition-transform duration-150 ease-linear"
                style={{ transform: `scaleX(${clampedProgress / 100})` }}
              />
            </div>
          </div>
        )}

        {/* Load Failure & Corrupt Cache Recovery Banner */}
        {(webLLM.status === 'error' || webLLM.classifiedError) && (
          <div
            data-testid="model-error-recovery-banner"
            className="p-3 rounded-xl bg-danger-tint border border-danger-border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
          >
            <div className="space-y-0.5 min-w-0">
              <div className="font-semibold text-danger flex items-center gap-1.5">
                <Warning size={15} weight="duotone" className="shrink-0" />
                <span>
                  {!webLLM.isWebGPUSupported
                    ? 'WebGPU Unavailable in This Browser'
                    : `Model Load Failed${webLLM.classifiedError ? ` (${webLLM.classifiedError.phase})` : ''}`}
                </span>
              </div>
              <p className="text-[11px] text-ink-secondary break-words">
                {webLLM.classifiedError?.message || webLLM.error}
              </p>
            </div>
            {webLLM.isWebGPUSupported && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  data-testid="retry-model-load-btn"
                  onClick={() => handleRetryLoad(false)}
                  className="px-2.5 py-1.5 rounded-lg bg-panel hover:bg-elevated text-ink border border-subtle text-xs flex items-center gap-1 cursor-pointer emil-press"
                >
                  <ArrowsClockwise size={14} weight="regular" />
                  <span>Retry</span>
                </button>
                <button
                  type="button"
                  data-testid="clean-cache-retry-btn"
                  onClick={() => handleRetryLoad(true)}
                  className="px-2.5 py-1.5 rounded-lg bg-danger-solid hover:bg-danger-solid-hover text-on-solid text-xs font-medium flex items-center gap-1 cursor-pointer emil-press"
                >
                  <Trash size={14} weight="regular" />
                  <span>Clean Cache &amp; Retry</span>
                </button>
              </div>
            )}
          </div>
        )}

        {actionError && (
          <div
            data-testid="model-action-error-banner"
            className="p-2.5 rounded-xl bg-danger-tint border border-danger-border flex items-center justify-between gap-2 text-xs text-danger"
          >
            <span>{actionError}</span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              aria-label="Dismiss error"
              className="w-6 h-6 rounded flex items-center justify-center text-danger hover:bg-panel/60 cursor-pointer shrink-0"
            >
              <X size={13} weight="bold" />
            </button>
          </div>
        )}

        {/* Search & Catalog Toggle Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="relative flex-1">
            <MagnifyingGlass
              size={14}
              weight="regular"
              className="text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            />
            <input
              type="text"
              data-testid="search-models-input"
              data-autofocus="true"
              aria-label="Filter SLMs by name, role, or model ID"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filter SLMs by name, role, or model ID..."
              className="w-full bg-canvas border border-subtle rounded-lg pl-8 pr-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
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
                ? 'bg-accent-solid border-accent-solid text-on-solid'
                : 'bg-canvas border-subtle text-ink-secondary hover:border-strong hover:text-ink'
            }`}
          >
            {showAllModels
              ? `Showing All WebLLM (${displayedCatalog.length})`
              : `Show all WebLLM models (${webLLM.models?.length ?? CURATED_SLM_PROFILES.length})`}
          </button>
        </div>

        {/* Grouped Catalog */}
        <div className="flex-1 overflow-y-auto space-y-4 pr-1 min-h-[240px]">
          {displayedCatalog.length === 0 ? (
            <div className="text-center py-10 bg-canvas rounded-xl border border-subtle text-xs text-ink-muted">
              No models match &ldquo;{searchTerm}&rdquo;.
            </div>
          ) : (
            <>
              {cachedEntries.length > 0 && (
                <section data-testid="model-group-cached" className="space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-ok">
                    <span>Cached ({cachedEntries.length})</span>
                  </div>
                  <div className="space-y-2">
                    {cachedEntries.map((item) => renderModelRow(item, true))}
                  </div>
                </section>
              )}

              {availableEntries.length > 0 && (
                <section data-testid="model-group-available" className="space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-ink-muted">
                    <span>
                      {showAllModels
                        ? `Available Models (${availableEntries.length})`
                        : `Recommended Models (${availableEntries.length})`}
                    </span>
                  </div>
                  <div className="space-y-2">
                    {availableEntries.map((item) => renderModelRow(item, false))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
        </>
        )}

        {/* Footer Controls */}
        <div className="pt-3 flex flex-wrap justify-between items-center gap-2 border-t border-subtle text-xs">
          <div className="flex items-center gap-2">
            {providerTab === 'webgpu' && webLLM.clearAllModelCaches && cachedSet.size > 0 && (
              <>
                {!confirmClearAll ? (
                  <button
                    type="button"
                    data-testid="clear-all-models-btn"
                    onClick={() => setConfirmClearAll(true)}
                    disabled={isClearingAll || isEngineBusy}
                    className="px-3 py-1.5 rounded-lg bg-canvas hover:bg-danger-tint border border-subtle hover:border-danger-border text-ink-secondary hover:text-danger text-xs transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50 emil-press"
                  >
                    <Trash size={14} weight="regular" />
                    <span>Clear All Cached Models</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="confirm-clear-all-models-btn"
                      onClick={handleConfirmClearAll}
                      disabled={isClearingAll}
                      className="px-3 py-1.5 rounded-lg bg-danger-solid hover:bg-danger-solid-hover text-on-solid font-medium text-xs transition-colors cursor-pointer"
                    >
                      {isClearingAll ? 'Clearing...' : 'Confirm Clear All'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearAll(false)}
                      className="px-2.5 py-1.5 rounded-lg bg-elevated hover:bg-strong/40 text-ink text-xs cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            {providerTab === 'webgpu' && webLLM.status === 'ready' && (
              <button
                type="button"
                data-testid="unload-webllm-btn"
                onClick={() => webLLM.unload()}
                className="px-3 py-1.5 rounded-lg bg-panel hover:bg-elevated text-ink-secondary hover:text-ink border border-subtle text-xs transition-colors cursor-pointer"
              >
                Unload Engine
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-on-solid font-medium transition-colors cursor-pointer emil-press"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
