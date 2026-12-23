import { useState, useCallback, useEffect, useRef } from 'react';
import {
  assessModelFit,
  classifyLoadError,
  createWebllmSession,
  probeDeviceCapabilities,
  type DeleteAllModelArtifactsResult,
  type DeviceCapabilityReport,
  type ModelAdapter,
  type ModelFitAssessment,
  type ModelRequest,
  type ModelResponse,
  type ModelStreamChunk,
  type RetryLoadOptions,
  type StorageCapacityAssessment,
  type WebLlmLoadFailure,
  type WebLlmModelInfo,
  type WebLlmSession,
} from '@nemoir/web-runtime';
import { UseWebLLMReturn, WebLLMLoadingStatus, WebLLMGenerateOptions } from '../types';
import {
  CURATED_DOWNLOAD_SIZE_OVERRIDES,
  DEFAULT_MODEL,
  INITIAL_CURATED_WEBLLM_MODELS,
  PRECISION_MODEL,
  TURBO_MODEL,
  getCuratedProfile,
  stripReasoningThinkTags,
} from '../utils/slmCatalog';
import { unwrapWebLLMSynthesisRequest } from '../services/nemoRuntimeBridge';

export { TURBO_MODEL, PRECISION_MODEL, DEFAULT_MODEL };

export const SELECTED_SLM_STORAGE_KEY = 'codeseek_selected_slm';

const isTestEnv =
  (typeof process !== 'undefined' &&
    (process.env?.NODE_ENV === 'test' || Boolean(process.env?.VITEST))) ||
  (typeof import.meta !== 'undefined' && Boolean((import.meta as any).env?.MODE === 'test'));

export interface UseWebLLMOptions {
  initialModel?: string;
  autoInit?: boolean;
  /** Automatically unload WebGPU weights after inactivity (ms). Defaults to 15 min in browser, 0 in tests. */
  idleUnloadMs?: number;
}

const DEFAULT_IDLE_UNLOAD_MS = 15 * 60 * 1000;

function pickBestLightModel(
  catalog: readonly WebLlmModelInfo[],
  report: DeviceCapabilityReport
): string {
  const needsF32 = report.webgpu.shaderF16Supported === false;
  if (needsF32) {
    const q4f32Match =
      catalog.find((m) => m.modelId.includes('Qwen2.5-Coder-0.5B') && m.modelId.includes('q4f32')) ||
      catalog.find((m) => m.modelId.includes('Qwen2.5-Coder-1.5B') && m.modelId.includes('q4f32')) ||
      catalog.find((m) => !m.requiredFeatures?.includes('shader-f16'));
    if (q4f32Match) return q4f32Match.modelId;
  }
  return TURBO_MODEL;
}

function shouldAutoDowngradeToTurbo(
  report: DeviceCapabilityReport,
  catalog: readonly WebLlmModelInfo[],
  cachedSet: ReadonlySet<string>
): boolean {
  if (report.webgpu.shaderF16Supported === false) {
    return true;
  }
  const precisionFit = computeModelFit(PRECISION_MODEL, catalog, report, cachedSet);
  if (
    precisionFit &&
    (precisionFit.category === 'oversized_vram' ||
      precisionFit.category === 'buffer_limit' ||
      precisionFit.category === 'missing_feature')
  ) {
    return true;
  }
  const mem =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory
      : undefined;
  if (typeof mem === 'number' && mem <= 4) {
    return true;
  }
  return false;
}

export function checkWebGPUSupport(): { supported: boolean; reason?: string } {
  if (typeof navigator === 'undefined') {
    return {
      supported: false,
      reason: 'Navigator API is not defined in the current runtime environment.',
    };
  }
  if (!('gpu' in navigator) || !(navigator as any).gpu) {
    return {
      supported: false,
      reason:
        'WebGPU is not supported in this browser. Please use Chrome 113+, Edge 113+, or a WebGPU-enabled browser.',
    };
  }
  return { supported: true };
}

function readStoredSelectedModel(): string | null {
  if (isTestEnv || typeof window === 'undefined' || !window.localStorage) {
    return null;
  }
  try {
    return window.localStorage.getItem(SELECTED_SLM_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredSelectedModel(modelId: string): void {
  if (isTestEnv || typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.setItem(SELECTED_SLM_STORAGE_KEY, modelId);
  } catch {
    // Ignore storage quota or sandbox restrictions
  }
}

function computeModelFit(
  modelId: string,
  catalog: readonly WebLlmModelInfo[],
  report: DeviceCapabilityReport | null,
  cachedSet: ReadonlySet<string>
): ModelFitAssessment | null {
  if (!report) return null;
  const info = catalog.find((m) => m.modelId === modelId);
  const curated = getCuratedProfile(modelId);
  const resolved: WebLlmModelInfo = info ?? {
    modelId,
    label: curated?.displayName ?? modelId,
    vramRequiredMb: curated?.vramRequiredMb ?? 1630,
    lowResourceRequired: curated?.lowResourceRequired ?? true,
    requiredFeatures: curated?.requiredFeatures ?? ['shader-f16'],
    estimatedDownloadBytes: curated?.estimatedDownloadBytes ?? 980 * 1024 * 1024,
  };
  return assessModelFit(resolved, report, {
    isCached: cachedSet.has(modelId),
    estimatedDownloadBytes: resolved.estimatedDownloadBytes,
  });
}

function sanitizeJsonOrText(content: string | null): string | null {
  if (!content) return content;
  const stripped = stripReasoningThinkTags(content);
  return stripped;
}

export function useWebLLM(
  initialModelOrOptions: string | UseWebLLMOptions = DEFAULT_MODEL,
  legacyOptions?: { autoInit?: boolean }
): UseWebLLMReturn {
  const explicitlyProvidedInitial =
    typeof initialModelOrOptions === 'string'
      ? initialModelOrOptions
      : initialModelOrOptions?.initialModel;
  const hasExplicitOrStoredModelRef = useRef<boolean | null>(null);
  const resolvedInitialModelRef = useRef<string | null>(null);
  if (resolvedInitialModelRef.current === null) {
    const storedModel = readStoredSelectedModel();
    hasExplicitOrStoredModelRef.current = Boolean(explicitlyProvidedInitial || storedModel);
    resolvedInitialModelRef.current =
      explicitlyProvidedInitial ?? storedModel ?? DEFAULT_MODEL;
  }
  const initialModel = resolvedInitialModelRef.current;

  const autoInit =
    typeof initialModelOrOptions === 'object'
      ? Boolean(initialModelOrOptions?.autoInit)
      : Boolean(legacyOptions?.autoInit);

  const idleUnloadMs =
    typeof initialModelOrOptions === 'object' && initialModelOrOptions?.idleUnloadMs !== undefined
      ? initialModelOrOptions.idleUnloadMs
      : isTestEnv
      ? 0
      : DEFAULT_IDLE_UNLOAD_MS;

  const [status, setStatus] = useState<WebLLMLoadingStatus>('unloaded');
  const [progress, setProgress] = useState<number>(0);
  const [progressText, setProgressText] = useState<string>(
    `WebLLM engine unloaded (${initialModel})`
  );
  const [currentModel, setCurrentModel] = useState<string | null>(initialModel);
  const [error, setError] = useState<string | null>(null);
  const [activeAdapter, setActiveAdapter] = useState<ModelAdapter | null>(null);
  const [models, setModels] = useState<readonly WebLlmModelInfo[]>(INITIAL_CURATED_WEBLLM_MODELS);
  const [cachedModels, setCachedModels] = useState<readonly string[]>([]);
  const [deviceCapabilities, setDeviceCapabilities] = useState<DeviceCapabilityReport | null>(null);
  const [modelFit, setModelFit] = useState<ModelFitAssessment | null>(null);
  const [storageAssessment, setStorageAssessment] = useState<StorageCapacityAssessment | null>(null);
  const [classifiedError, setClassifiedError] = useState<WebLlmLoadFailure | null>(null);

  const statusRef = useRef<WebLLMLoadingStatus>('unloaded');
  const currentModelRef = useRef<string>(initialModel);
  const sessionRef = useRef<WebLlmSession | null>(null);
  const sessionInitPromiseRef = useRef<Promise<WebLlmSession> | null>(null);
  const sessionEpochRef = useRef<number>(0);
  const unmountedRef = useRef<boolean>(false);
  const isLoadedRef = useRef<boolean>(false);
  const isInterruptedRef = useRef<boolean>(false);
  const loadAbortRef = useRef<AbortController | null>(null);
  const modelsRef = useRef<readonly WebLlmModelInfo[]>(INITIAL_CURATED_WEBLLM_MODELS);
  modelsRef.current = models;
  const cachedModelsRef = useRef<readonly string[]>([]);
  cachedModelsRef.current = cachedModels;
  const lastProgressCommitRef = useRef<{ time: number; pct: number }>({ time: 0, pct: -1 });
  const idleUnloadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isWebGPUSupported = checkWebGPUSupport().supported;

  const updateStatus = useCallback((next: WebLLMLoadingStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const ensureSession = useCallback(async (): Promise<WebLlmSession> => {
    if (sessionRef.current) {
      return sessionRef.current;
    }
    if (sessionInitPromiseRef.current) {
      return sessionInitPromiseRef.current;
    }
    const gpuCheck = checkWebGPUSupport();
    if (!gpuCheck.supported) {
      throw new Error(gpuCheck.reason || 'WebGPU is not supported in this browser.');
    }

    const initEpoch = sessionEpochRef.current;
    const promise = createWebllmSession({
      workerFactory: () =>
        new Worker(new URL('../workers/webllm.worker.ts', import.meta.url), {
          type: 'module',
        }),
      modelDownloadSizeOverrides: CURATED_DOWNLOAD_SIZE_OVERRIDES,
      onProgress: (report) => {
        if (unmountedRef.current || sessionEpochRef.current !== initEpoch) return;
        const pct =
          report.progress <= 1 ? Math.round(report.progress * 100) : Math.round(report.progress);
        const now = Date.now();
        const prev = lastProgressCommitRef.current;
        if (
          pct === 100 ||
          pct === 0 ||
          Math.abs(pct - prev.pct) >= 2 ||
          now - prev.time >= 120
        ) {
          lastProgressCommitRef.current = { time: now, pct };
          setProgress(pct);
          setProgressText(report.text);
        }
      },
    }).then((session) => {
      if (unmountedRef.current || sessionEpochRef.current !== initEpoch) {
        void session.dispose();
        throw new Error('WebLLM session cancelled');
      }
      sessionRef.current = session;
      if (session.models.length > 0) {
        modelsRef.current = session.models;
        setModels(session.models);
      }
      return session;
    });

    sessionInitPromiseRef.current = promise;
    try {
      return await promise;
    } finally {
      if (sessionInitPromiseRef.current === promise) {
        sessionInitPromiseRef.current = null;
      }
    }
  }, []);

  const syncCacheAndStorage = useCallback(
    async (session: WebLlmSession, targetModelId: string) => {
      try {
        (session as unknown as { invalidateCachedState?: () => void }).invalidateCachedState?.();
        const cached = await session.cachedModelIds();
        cachedModelsRef.current = cached;
        setCachedModels(cached);
      } catch {
        // Best-effort cache lookup
      }
      try {
        const storage = await session.assessStorage(targetModelId);
        setStorageAssessment(storage);
      } catch {
        // Best-effort storage estimate
      }
    },
    []
  );

  const refreshCatalogAndCache = useCallback(async (): Promise<void> => {
    const gpuCheck = checkWebGPUSupport();
    if (!gpuCheck.supported) return;
    try {
      const session = await ensureSession();
      await syncCacheAndStorage(session, currentModelRef.current);
    } catch {
      // Best-effort refresh when inspecting catalog
    }
  }, [ensureSession, syncCacheAndStorage]);

  const assessModelStorage = useCallback(
    async (modelId: string): Promise<StorageCapacityAssessment | null> => {
      try {
        const session = await ensureSession();
        const assessment = await session.assessStorage(modelId);
        if (modelId === currentModelRef.current) {
          setStorageAssessment(assessment);
        }
        return assessment;
      } catch {
        return null;
      }
    },
    [ensureSession]
  );

  const getModelFit = useCallback(
    (modelId: string): ModelFitAssessment | null => {
      const cachedSet = new Set(cachedModelsRef.current);
      if (isLoadedRef.current && currentModelRef.current) {
        cachedSet.add(currentModelRef.current);
      }
      return computeModelFit(modelId, modelsRef.current, deviceCapabilities, cachedSet);
    },
    [deviceCapabilities]
  );

  const unload = useCallback(async (reasonText?: string) => {
    if (idleUnloadTimerRef.current) {
      clearTimeout(idleUnloadTimerRef.current);
      idleUnloadTimerRef.current = null;
    }
    sessionEpochRef.current += 1;
    isInterruptedRef.current = true;
    loadAbortRef.current?.abort();
    loadAbortRef.current = null;
    isLoadedRef.current = false;
    setActiveAdapter(null);

    const session = sessionRef.current;
    sessionRef.current = null;
    if (session) {
      try {
        await session.dispose();
      } catch {
        // Ignore dispose error
      }
    }
    updateStatus('unloaded');
    setProgress(0);
    setProgressText(typeof reasonText === 'string' ? reasonText : 'WebLLM Engine unloaded');
    setError(null);
    setClassifiedError(null);
  }, [updateStatus]);

  const touchIdleUnloadTimer = useCallback(() => {
    if (idleUnloadTimerRef.current) {
      clearTimeout(idleUnloadTimerRef.current);
      idleUnloadTimerRef.current = null;
    }
    if (idleUnloadMs <= 0) return;
    idleUnloadTimerRef.current = setTimeout(() => {
      if (isLoadedRef.current && statusRef.current === 'ready') {
        void unload('Unloaded after idle timeout to free GPU VRAM');
      }
    }, idleUnloadMs);
  }, [idleUnloadMs, unload]);

  const runWarmupIfNeeded = useCallback(async (session: WebLlmSession) => {
    if (isTestEnv) return;
    try {
      await session.adapter.complete({
        stageId: 'Warmup',
        messages: [{ role: 'user', content: 'warmup' }],
        tools: [],
        outputSchema: {},
        options: { maxTokens: 1, temperature: 0, constrainedDecoding: false },
      });
    } catch {
      // Ignore background warmup failure in headless or unsupported environments
    }
  }, []);

  const performLoad = useCallback(
    async (targetModel: string, mode: 'load' | 'retry', retryOpts?: RetryLoadOptions): Promise<void> => {
      const gpuCheck = checkWebGPUSupport();
      if (!gpuCheck.supported) {
        const errMsg = gpuCheck.reason || 'WebGPU is not supported in this browser.';
        updateStatus('error');
        setError(errMsg);
        setClassifiedError(classifyLoadError(targetModel, errMsg));
        setProgressText(errMsg);
        throw new Error(errMsg);
      }

      loadAbortRef.current?.abort();
      const ac = new AbortController();
      loadAbortRef.current = ac;

      isInterruptedRef.current = false;
      isLoadedRef.current = false;
      updateStatus('loading');
      setError(null);
      setClassifiedError(null);
      setProgress(0);
      setProgressText(`Initializing WebLLM engine for ${targetModel}...`);
      currentModelRef.current = targetModel;
      setCurrentModel(targetModel);

      try {
        const session = await ensureSession();

        if (mode === 'retry') {
          await session.retryLoad(targetModel, retryOpts, ac.signal);
        } else if (session.currentModelId && session.currentModelId !== targetModel) {
          await session.switchModel(targetModel, ac.signal);
        } else {
          await session.ensureLoaded(targetModel, ac.signal);
        }

        if (ac.signal.aborted || loadAbortRef.current !== ac) {
          return;
        }

        writeStoredSelectedModel(targetModel);
        isLoadedRef.current = true;
        updateStatus('ready');
        setProgress(100);
        setProgressText(`WebLLM ready: ${targetModel}`);
        setActiveAdapter(session.adapter);
        touchIdleUnloadTimer();

        void syncCacheAndStorage(session, targetModel);
        void runWarmupIfNeeded(session);
      } catch (err: any) {
        // If a newer loadModel() superseded this one, do not clobber the active download's UI state.
        if (loadAbortRef.current !== ac) {
          return;
        }
        if (ac.signal.aborted) {
          isLoadedRef.current = false;
          setActiveAdapter(null);
          updateStatus('unloaded');
          setProgress(0);
          setProgressText('Model download cancelled');
          setError(null);
          setClassifiedError(null);
          return;
        }
        const sessionFailure = sessionRef.current?.lastLoadFailure ?? null;
        const failure = sessionFailure ?? classifyLoadError(targetModel, err);
        setClassifiedError(failure);
        isLoadedRef.current = false;
        setActiveAdapter(null);
        const errorMsg = err?.message || `Failed to load WebLLM model: ${targetModel}`;
        updateStatus('error');
        setError(errorMsg);
        setProgressText(`Model load failed (${failure.phase}): ${errorMsg}`);
        throw err;
      } finally {
        if (loadAbortRef.current === ac) {
          loadAbortRef.current = null;
        }
      }
    },
    [ensureSession, runWarmupIfNeeded, syncCacheAndStorage, touchIdleUnloadTimer, updateStatus]
  );

  const loadModel = useCallback(
    async (modelId?: string): Promise<void> => {
      const targetModel = modelId || currentModelRef.current || DEFAULT_MODEL;
      return performLoad(targetModel, 'load');
    },
    [performLoad]
  );

  const retryLoad = useCallback(
    async (modelId?: string, opts?: RetryLoadOptions): Promise<void> => {
      const targetModel = modelId || currentModelRef.current || DEFAULT_MODEL;
      return performLoad(targetModel, 'retry', opts);
    },
    [performLoad]
  );

  const selectModel = useCallback(
    async (modelId: string): Promise<void> => {
      currentModelRef.current = modelId;
      setCurrentModel(modelId);
      writeStoredSelectedModel(modelId);
      if (isLoadedRef.current || statusRef.current === 'ready') {
        await loadModel(modelId);
      } else {
        void assessModelStorage(modelId);
      }
    },
    [assessModelStorage, loadModel]
  );

  const initEngine = useCallback(
    async (modelId?: string): Promise<void> => {
      return loadModel(modelId);
    },
    [loadModel]
  );

  // Probe hardware capabilities & initialize on mount if requested
  useEffect(() => {
    const gpuCheck = checkWebGPUSupport();
    if (!gpuCheck.supported) {
      updateStatus('error');
      const errReason = gpuCheck.reason || 'WebGPU is not supported in this browser.';
      setError(errReason);
      setProgressText(`WebGPU unavailable: ${errReason}`);
      return;
    }

    setError(null);
    setProgressText(`WebGPU detected. Ready to load ${initialModel}`);

    let cancelled = false;
    if (!isTestEnv) {
      probeDeviceCapabilities()
        .then((report) => {
          if (cancelled) return;
          setDeviceCapabilities(report);
          if (
            !hasExplicitOrStoredModelRef.current &&
            !autoInit &&
            statusRef.current === 'unloaded' &&
            !loadAbortRef.current &&
            shouldAutoDowngradeToTurbo(report, modelsRef.current, new Set(cachedModelsRef.current))
          ) {
            const lightModel = pickBestLightModel(modelsRef.current, report);
            if (lightModel !== currentModelRef.current) {
              currentModelRef.current = lightModel;
              setCurrentModel(lightModel);
              setProgressText(`Auto-selected ${lightModel} for constrained GPU/RAM`);
            }
          }
        })
        .catch(() => {
          // Best-effort hardware probe
        });
    }

    if (autoInit) {
      loadModel(initialModel).catch((e) => {
        console.error('Auto-initialization failed:', e);
      });
    }

    return () => {
      cancelled = true;
    };
  }, [initialModel, autoInit, loadModel, updateStatus]);

  // Recompute active model fit whenever hardware probe, selected model, or cache changes
  useEffect(() => {
    if (!deviceCapabilities || !currentModel) return;
    const cachedSet = new Set(cachedModels);
    if (isLoadedRef.current || status === 'ready') {
      cachedSet.add(currentModel);
    }
    setModelFit(computeModelFit(currentModel, models, deviceCapabilities, cachedSet));
  }, [deviceCapabilities, currentModel, models, cachedModels, status]);

  // Cleanup active worker/session & idle timer on hook unmount
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      sessionEpochRef.current += 1;
      sessionInitPromiseRef.current = null;
      if (idleUnloadTimerRef.current) {
        clearTimeout(idleUnloadTimerRef.current);
        idleUnloadTimerRef.current = null;
      }
      loadAbortRef.current?.abort();
      const s = sessionRef.current;
      sessionRef.current = null;
      if (s) {
        void s.dispose();
      }
    };
  }, []);

  const generate = useCallback(
    async (
      prompt: string | Array<{ role: 'user' | 'assistant' | 'system'; content: string }>,
      onToken?: (tokenChunk: string, accumulated: string) => void,
      options?: WebLLMGenerateOptions
    ): Promise<string> => {
      if (isInterruptedRef.current) {
        isInterruptedRef.current = false;
      }

      const session = sessionRef.current;
      if (
        !session ||
        !isLoadedRef.current ||
        statusRef.current === 'loading' ||
        statusRef.current === 'unloaded'
      ) {
        throw new Error('WebLLM engine is not loaded. Please call initEngine() first.');
      }

      updateStatus('generating');
      let rawAccumulated = '';
      let lastCleanAccumulated = '';

      const messages: Record<string, unknown>[] =
        typeof prompt === 'string'
          ? [
              {
                role: 'system',
                content:
                  'You are CodeSeek AI, an ultra-fast, local code intelligence engine. Synthesize clear, direct, and structured technical explanations without conversational filler, disclaimers, or speculation.',
              },
              { role: 'user', content: prompt },
            ]
          : prompt.map((m) => ({ role: m.role, content: m.content }));

      const request: ModelRequest = {
        stageId: 'Synthesizing',
        messages,
        tools: [],
        outputSchema: {},
        options: {
          maxTokens: options?.maxTokens ?? 220,
          temperature: options?.temperature ?? 0.2,
          presencePenalty: options?.presencePenalty ?? 0.1,
          constrainedDecoding: false,
        },
      };

      try {
        const adapter = session.adapter;
        if (adapter.stream) {
          for await (const chunk of adapter.stream(request)) {
            if (isInterruptedRef.current) {
              break;
            }
            if (chunk.kind === 'delta' && chunk.text) {
              rawAccumulated += chunk.text;
              const clean = stripReasoningThinkTags(rawAccumulated);
              if (clean.length > lastCleanAccumulated.length) {
                const cleanDelta = clean.startsWith(lastCleanAccumulated)
                  ? clean.slice(lastCleanAccumulated.length)
                  : clean;
                lastCleanAccumulated = clean;
                if (cleanDelta && onToken) {
                  onToken(cleanDelta, clean);
                }
              }
            }
          }
        } else {
          const resp = await adapter.complete(request);
          const clean = stripReasoningThinkTags(resp.content || '');
          lastCleanAccumulated = clean;
          if (clean && onToken) {
            onToken(clean, clean);
          }
        }

        if (isLoadedRef.current) {
          updateStatus('ready');
          touchIdleUnloadTimer();
        }
        return lastCleanAccumulated;
      } catch (err: any) {
        if (isInterruptedRef.current) {
          if (isLoadedRef.current) {
            updateStatus('ready');
            touchIdleUnloadTimer();
          }
          return lastCleanAccumulated;
        }
        if (isLoadedRef.current) {
          updateStatus('error');
        }
        const errStr = err?.message || 'Error occurred during generation';
        setError(errStr);
        throw err;
      }
    },
    [touchIdleUnloadTimer, updateStatus]
  );

  const generateStream = useCallback(
    async (
      prompt: string | Array<{ role: 'user' | 'assistant' | 'system'; content: string }>,
      onToken?: (tokenChunk: string, accumulated: string) => void,
      options?: WebLLMGenerateOptions
    ): Promise<string> => {
      return generate(prompt, onToken, options);
    },
    [generate]
  );

  const interrupt = useCallback(async () => {
    isInterruptedRef.current = true;
    if (sessionRef.current) {
      try {
        await sessionRef.current.interrupt();
      } catch {
        // Ignore interrupt error
      }
    }
    if (isLoadedRef.current) {
      updateStatus('ready');
    }
  }, [updateStatus]);

  const deleteModelCache = useCallback(
    async (modelId: string): Promise<void> => {
      if (isLoadedRef.current && currentModelRef.current === modelId) {
        await unload();
      }
      const session = await ensureSession();
      await session.deleteModelArtifacts(modelId);
      await syncCacheAndStorage(session, currentModelRef.current);
    },
    [ensureSession, syncCacheAndStorage, unload]
  );

  const clearAllModelCaches = useCallback(
    async (): Promise<DeleteAllModelArtifactsResult | null> => {
      if (isLoadedRef.current) {
        await unload();
      }
      const session = await ensureSession();
      isLoadedRef.current = false;
      setActiveAdapter(null);
      updateStatus('unloaded');
      setProgress(0);
      setProgressText('Cleared cached WebLLM model weights');
      setError(null);
      setClassifiedError(null);

      const res = await session.deleteAllModelArtifacts();
      await syncCacheAndStorage(session, currentModelRef.current);
      return res;
    },
    [ensureSession, syncCacheAndStorage, unload, updateStatus]
  );

  const createModelAdapter = useCallback((): ModelAdapter => {
    const getBaseAdapter = (): ModelAdapter | undefined => sessionRef.current?.adapter;
    const modelDescriptorName = currentModelRef.current;

    const adapter: ModelAdapter & { name: string; apiMode: string } = {
      name: modelDescriptorName,
      apiMode: 'webllm-webgpu',
      async complete(request: ModelRequest): Promise<ModelResponse> {
        const base = getBaseAdapter();
        if (!base) {
          throw new Error('WebLLM engine is not loaded; call loadModel() first.');
        }
        const prepared = unwrapWebLLMSynthesisRequest(request);
        updateStatus('generating');
        try {
          const res = await base.complete(prepared);
          touchIdleUnloadTimer();
          return {
            ...res,
            content: sanitizeJsonOrText(res.content),
          };
        } finally {
          if (isLoadedRef.current && statusRef.current === 'generating') {
            updateStatus('ready');
          }
        }
      },
      async *stream(request: ModelRequest): AsyncIterable<ModelStreamChunk> {
        const base = getBaseAdapter();
        if (!base || !base.stream) {
          throw new Error('WebLLM engine is not loaded; call loadModel() first.');
        }
        const prepared = unwrapWebLLMSynthesisRequest(request);
        let rawAcc = '';
        let cleanAcc = '';
        updateStatus('generating');
        try {
          for await (const chunk of base.stream(prepared)) {
            if (chunk.kind === 'delta' && chunk.text) {
              rawAcc += chunk.text;
              const clean = stripReasoningThinkTags(rawAcc);
              if (clean.length > cleanAcc.length) {
                const cleanDelta = clean.startsWith(cleanAcc)
                  ? clean.slice(cleanAcc.length)
                  : clean;
                cleanAcc = clean;
                if (cleanDelta) {
                  yield { kind: 'delta', channel: chunk.channel ?? 'assistant', text: cleanDelta };
                }
              }
            } else if (chunk.kind === 'completed') {
              yield {
                kind: 'completed',
                response: chunk.response
                  ? {
                      ...chunk.response,
                      content: sanitizeJsonOrText(chunk.response.content),
                    }
                  : undefined,
              };
            } else {
              yield chunk;
            }
          }
          touchIdleUnloadTimer();
        } finally {
          if (isLoadedRef.current && statusRef.current === 'generating') {
            updateStatus('ready');
          }
        }
      },
    };
    return adapter;
  }, [touchIdleUnloadTimer, updateStatus]);

  return {
    status,
    progress,
    progressText,
    currentModel,
    error,
    isWebGPUSupported,
    engine: activeAdapter,
    loadModel,
    initEngine,
    generate,
    generateStream,
    interrupt,
    unload,
    models,
    cachedModels,
    deviceCapabilities,
    modelFit,
    storageAssessment,
    classifiedError,
    selectModel,
    refreshCatalogAndCache,
    assessModelStorage,
    getModelFit,
    retryLoad,
    deleteModelCache,
    clearAllModelCaches,
    createModelAdapter,
  };
}
